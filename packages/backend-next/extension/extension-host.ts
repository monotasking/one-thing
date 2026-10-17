import { EXTENSION_ID_PATTERN, type ExtensionManifest } from '@onething/contract/extension-manifest'
import { STAGES, type Patch, type Stage, type StageData, type TransformStage } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { createExtensionApi, type ExtensionApi, type ExtensionCollections } from './extension-api.js'
import { nodeFileAccess, type FileAccess } from './extension-files.js'
import { ExtensionConflictError, mergePatch, type WrittenBy } from './extension-merge.js'
import { orderByDependencies, orderForStage } from './extension-order.js'

export type ExtensionExports = Readonly<Record<string, unknown>>

export interface ExtensionDefinition {
  readonly manifest: ExtensionManifest
  activate(api: ExtensionApi): ExtensionExports | void | Promise<ExtensionExports | void>
}

export function defineExtension(definition: ExtensionDefinition): ExtensionDefinition {
  return definition
}

export interface StageContext {
  readonly sessionId: string
  readonly runId: string | null
  readonly signal: AbortSignal
  readonly log: Logger
  readonly recordStageChange?: (change: { readonly stage: Stage; readonly by: string; readonly fields: readonly string[] }) => void
}

export type TransformFn<S extends Stage> = (data: Readonly<StageData[S]>, ctx: StageContext) => Patch<S> | undefined | Promise<Patch<S> | undefined>
export type ObserveFn<S extends Stage> = (data: Readonly<StageData[S]>, ctx: StageContext) => void | Promise<void>

export class ExtensionLoadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtensionLoadError'
  }
}

export class BudgetExceededError extends Error {
  constructor(readonly budgetMs: number) {
    super(`超过预算 ${budgetMs}ms`)
    this.name = 'BudgetExceededError'
  }
}

export class StageTransformError extends Error {
  constructor(readonly stage: Stage, readonly extensionId: string, readonly cause: unknown) {
    super(`扩展 ${extensionId} 在 ${stage} 相位的变换失败:${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'StageTransformError'
  }
}

export const OBSERVE_BUDGET_FALLBACK_MS = 30_000

export type ExtensionStatus = 'loaded' | 'active' | 'inactive' | 'unmet'

export interface ExtensionListRow {
  readonly id: string
  readonly status: ExtensionStatus
  readonly reason: string | null
}

interface LoadedExtension {
  readonly definition: ExtensionDefinition
  status: ExtensionStatus
  reason: string | null
  exports: ExtensionExports
  readonly transforms: Map<Stage, TransformFn<Stage>[]>
  readonly observes: Map<Stage, ObserveFn<Stage>[]>
  readonly disposers: Array<() => void | Promise<void>>
  queue: Promise<void>
}

export interface ExtensionHostOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly activateBudgetMs?: number
  readonly files?: FileAccess
  readonly capabilities?: readonly string[]
}

export class ExtensionHost {
  private readonly extensions = new Map<string, LoadedExtension>()
  private activationOrder: string[] = []
  private readonly stageOrder = new Map<Stage, string[]>()
  private readonly clock: Clock
  private readonly log: Logger
  private readonly activateBudgetMs: number
  private readonly files: FileAccess
  private readonly capabilities: ReadonlySet<string>
  private collections: ExtensionCollections | null = null

  constructor(options: ExtensionHostOptions) {
    this.clock = options.clock
    this.log = options.log.child('extension')
    this.activateBudgetMs = options.activateBudgetMs ?? 10_000
    this.files = options.files ?? nodeFileAccess
    this.capabilities = new Set(options.capabilities ?? [])
  }

  bindCollections(collections: ExtensionCollections): void {
    this.collections = collections
  }

  load(definitions: readonly ExtensionDefinition[]): void {
    const manifests = definitions.map((d) => d.manifest)
    const seen = new Set<string>()
    for (const manifest of manifests) {
      if (!EXTENSION_ID_PATTERN.test(manifest.id)) throw new ExtensionLoadError(`扩展 id 不合法:${manifest.id}(小写字母开头,只许小写字母、数字、连字符)`)
      if (this.extensions.has(manifest.id) || seen.has(manifest.id)) throw new ExtensionLoadError(`扩展 id 重复:${manifest.id}`)
      seen.add(manifest.id)
      for (const stage of Object.keys(manifest.stages ?? {})) {
        if (!(stage in STAGES)) throw new ExtensionLoadError(`扩展 ${manifest.id} 的清单声明了不存在的阶段 ${stage}`)
      }
    }
    const all = [...[...this.extensions.values()].map((e) => e.definition.manifest), ...manifests]
    this.activationOrder = orderByDependencies(all)
    for (const stage of Object.keys(STAGES) as Stage[]) this.stageOrder.set(stage, orderForStage(all, stage))
    for (const definition of definitions) {
      this.extensions.set(definition.manifest.id, {
        definition, status: 'loaded', reason: null, exports: {}, transforms: new Map(), observes: new Map(), disposers: [], queue: Promise.resolve(),
      })
    }
  }

  async activateAll(): Promise<void> {
    for (const id of this.activationOrder) {
      const extension = this.extensions.get(id)
      if (!extension || extension.status !== 'loaded') continue
      const unmet = this.unmetReason(extension)
      if (unmet !== null) {
        extension.status = 'unmet'
        extension.reason = unmet
        this.log.warn('extension not activated', { ext: id, reason: unmet })
        continue
      }
      await this.activate(id)
    }
  }

  private unmetReason(extension: LoadedExtension): string | null {
    const manifest = extension.definition.manifest
    const missing = (manifest.requires ?? []).filter((capability) => !this.capabilities.has(capability))
    if (missing.length > 0) return `缺宿主能力:${missing.join(', ')}`
    const blocked = (manifest.dependencies ?? []).filter((dependency) => this.extensions.get(dependency)?.status !== 'active')
    if (blocked.length > 0) return `依赖没有激活:${blocked.join(', ')}`
    return null
  }

  async activate(id: string): Promise<void> {
    const extension = this.require(id)
    if (extension.status === 'active') return
    for (const dependency of extension.definition.manifest.dependencies ?? []) {
      if (this.require(dependency).status !== 'active') throw new ExtensionLoadError(`扩展 ${id} 的依赖 ${dependency} 还没激活`)
    }
    const api = createExtensionApi({
      id,
      log: this.log.child(id),
      clock: this.clock,
      files: this.files,
      storageKinds: extension.definition.manifest.storage?.kinds ?? [],
      settingsDeclared: extension.definition.manifest.settings !== undefined,
      registerTransform: (stage, fn) => this.register(extension.transforms, stage, fn as TransformFn<Stage>),
      registerObserve: (stage, fn) => this.register(extension.observes, stage, fn as ObserveFn<Stage>),
      exportsOf: (other) => this.exportsOf(other),
      onDispose: (fn) => { extension.disposers.push(fn) },
      collections: () => {
        if (this.collections === null) throw new ExtensionLoadError('集合还没绑定:装配要在 activateAll 之前调 bindCollections')
        return this.collections
      },
    })
    const controller = new AbortController()
    const result = await this.withBudget(() => Promise.resolve(extension.definition.activate(api)), this.activateBudgetMs, controller)
    extension.exports = result ?? {}
    extension.status = 'active'
    extension.reason = null
  }

  async deactivate(id: string): Promise<void> {
    const extension = this.require(id)
    if (extension.status !== 'active') return
    await extension.queue
    for (const dispose of extension.disposers.splice(0).reverse()) {
      try {
        await dispose()
      } catch (err) {
        this.log.warn('extension dispose failed', { ext: id, err })
      }
    }
    extension.transforms.clear()
    extension.observes.clear()
    extension.exports = {}
    extension.status = 'inactive'
  }

  async dispose(): Promise<void> {
    for (const id of [...this.activationOrder].reverse()) await this.deactivate(id)
  }

  exportsOf(id: string): ExtensionExports {
    const extension = this.require(id)
    if (extension.status !== 'active') throw new ExtensionLoadError(`扩展 ${id} 没有激活,拿不到它的 exports`)
    return extension.exports
  }

  list(): ExtensionListRow[] {
    return [...this.extensions.values()].map((e) => ({ id: e.definition.manifest.id, status: e.status, reason: e.reason }))
  }

  async transform<S extends TransformStage>(stage: S, data: StageData[S], ctx: StageContext): Promise<StageData[S]> {
    const spec = STAGES[stage]
    let current = Object.freeze({ ...data }) as unknown as StageData[S]
    const writtenBy: WrittenBy = new Map()
    for (const { id, fn } of this.handlers(stage, 'transforms')) {
      const controller = linkedController(ctx.signal)
      const started = this.clock.now()
      let patch: Patch<S> | undefined
      try {
        patch = await this.withBudget(() => Promise.resolve(fn(current, { ...ctx, signal: controller.signal })), spec.budgetMs, controller)
      } catch (err) {
        this.log.warn('extension transform failed', { ext: id, stage, ms: this.clock.now() - started, err })
        if (spec.onFail === 'fail') throw new StageTransformError(stage, id, err)
        if (spec.onFail === 'veto') {
          current = this.applyVeto(stage, current, id, err, writtenBy)
          ctx.recordStageChange?.({ stage, by: id, fields: ['veto'] })
        }
        continue
      } finally {
        controller.unlink()
      }
      current = this.applyPatch(stage, current, patch, writtenBy, id, ctx)
    }
    if (spec.modes.includes('observe')) this.observe(stage, current, ctx)
    return current
  }

  transformSync<S extends 'environment'>(stage: S, data: StageData[S], ctx: StageContext): StageData[S] {
    const spec = STAGES[stage]
    let current = Object.freeze({ ...data }) as unknown as StageData[S]
    const writtenBy: WrittenBy = new Map()
    for (const { id, fn } of this.handlers(stage, 'transforms')) {
      const started = this.clock.now()
      let patch: Patch<S> | undefined | Promise<Patch<S> | undefined>
      try {
        patch = fn(current, ctx)
      } catch (err) {
        this.log.warn('extension transform failed', { ext: id, stage, err })
        continue
      }
      if (patch instanceof Promise) {
        void patch.catch(() => undefined)
        this.log.warn('extension transform must be synchronous', { ext: id, stage })
        continue
      }
      const elapsed = this.clock.now() - started
      if (elapsed > spec.budgetMs) {
        this.log.warn('extension transform over budget', { ext: id, stage, ms: elapsed, budgetMs: spec.budgetMs })
        continue
      }
      current = this.applyPatch(stage, current, patch, writtenBy, id, ctx)
    }
    if (spec.modes.includes('observe')) this.observe(stage, current, ctx)
    return current
  }

  observe<S extends Stage>(stage: S, data: StageData[S], ctx: StageContext): void {
    const frozen = Object.freeze({ ...data }) as unknown as StageData[S]
    const budgetMs = Number.isFinite(STAGES[stage].budgetMs) ? STAGES[stage].budgetMs : OBSERVE_BUDGET_FALLBACK_MS
    for (const { id, fn, extension } of this.handlers(stage, 'observes')) {
      extension.queue = extension.queue.then(async () => {
        const controller = linkedController(ctx.signal)
        try {
          await this.withBudget(() => Promise.resolve(fn(frozen, { ...ctx, signal: controller.signal })), budgetMs, controller)
        } catch (err) {
          this.log.warn('extension observe failed', { ext: id, stage, err })
        } finally {
          controller.unlink()
        }
      })
    }
  }

  async settled(): Promise<void> {
    await Promise.all([...this.extensions.values()].map((e) => e.queue))
  }

  private applyPatch<S extends Stage>(stage: S, current: StageData[S], patch: Patch<S> | undefined, writtenBy: WrittenBy, id: string, ctx: StageContext): StageData[S] {
    if (patch === undefined) return current
    let merged: { data: StageData[S]; changed: string[] }
    try {
      merged = mergePatch(stage, current, patch, writtenBy, id)
    } catch (err) {
      if (err instanceof ExtensionConflictError) throw err
      this.log.warn('extension patch rejected', { ext: id, stage, err })
      return current
    }
    if (merged.changed.length > 0) ctx.recordStageChange?.({ stage, by: id, fields: merged.changed })
    return Object.freeze(merged.data) as unknown as StageData[S]
  }

  private applyVeto<S extends Stage>(stage: S, current: StageData[S], id: string, err: unknown, writtenBy: WrittenBy): StageData[S] {
    if ((current as { veto?: unknown }).veto) return current
    const reason = err instanceof Error ? err.message : String(err)
    const veto = { by: id, reason: `审查没有放行:${reason}` }
    writtenBy.set('veto', id)
    return Object.freeze({ ...(current as object), veto }) as unknown as StageData[S]
  }

  private handlers<K extends 'transforms' | 'observes'>(stage: Stage, kind: K) {
    const out: Array<{ id: string; fn: K extends 'transforms' ? TransformFn<Stage> : ObserveFn<Stage>; extension: LoadedExtension }> = []
    for (const id of this.stageOrder.get(stage) ?? []) {
      const extension = this.extensions.get(id)
      if (!extension || extension.status !== 'active') continue
      for (const fn of extension[kind].get(stage) ?? []) out.push({ id, fn: fn as never, extension })
    }
    return out
  }

  private register<F>(map: Map<Stage, F[]>, stage: Stage, fn: F): () => void {
    const list = map.get(stage) ?? []
    list.push(fn)
    map.set(stage, list)
    return () => {
      const index = list.indexOf(fn)
      if (index >= 0) list.splice(index, 1)
    }
  }

  private require(id: string): LoadedExtension {
    const extension = this.extensions.get(id)
    if (!extension) throw new ExtensionLoadError(`没有这只扩展:${id}`)
    return extension
  }

  private withBudget<T>(run: () => Promise<T>, budgetMs: number, controller: AbortController): Promise<T> {
    if (!Number.isFinite(budgetMs)) return run()
    return new Promise<T>((resolve, reject) => {
      const cancel = this.clock.setTimeout(() => {
        controller.abort()
        reject(new BudgetExceededError(budgetMs))
      }, budgetMs)
      run().then(
        (value) => { cancel(); resolve(value) },
        (err) => { cancel(); reject(err) },
      )
    })
  }
}

function linkedController(outer: AbortSignal): AbortController & { unlink(): void } {
  const controller = new AbortController() as AbortController & { unlink(): void }
  const onAbort = (): void => { controller.abort() }
  if (outer.aborted) controller.abort()
  else outer.addEventListener('abort', onAbort, { once: true })
  controller.unlink = () => { outer.removeEventListener('abort', onAbort) }
  return controller
}
