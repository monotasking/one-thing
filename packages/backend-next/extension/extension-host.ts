import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { EXTENSION_ID_PATTERN, type ExtensionManifest } from '@onething/contract/extension-manifest'
import { manifestFrom } from './extension-manifest-in.js'
import { contributedChange, type ContributedChange, type ContributeQuestion } from '@onething/contract/contribution'
import { STAGES, appendable, type AnswerOptions, type AnswerStage, type Patch, type Stage, type StageAnswer, type StageData, type TransformStage } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { Storage } from '@onething/backend-next/storage'
import type { ManifestOnWire } from '@onething/contract/extension-protocol'
import type { ProtocolExtension } from '@onething/extension-sdk/host'
import { createExtensionApi, type ExtensionApi, type ExtensionCollections, type SignalEmitter } from './extension-api.js'
import { memoryLine, overProtocol, type ExtensionLine } from './extension-bridge.js'
import { ExtensionChild, type ExtensionEnd } from './extension-child.js'
import { nodeFileAccess, type FileAccess } from './extension-files.js'
import { ExtensionHealth, parseHealthBook, type DisabledRecord, type ExtensionHealthRow, type ExtensionSurface, type ExtensionTier, type HealthChange } from './extension-health.js'
import { ExtensionConflictError, mergePatch, type WrittenBy } from './extension-merge.js'
import { OnDemandExtension } from './extension-on-demand.js'
import { orderByDependencies } from './extension-order.js'
import { ExtensionReplacements, type NamedExtension } from './extension-replace.js'
import { ChangeCount, StageRoster, isGlobal, type SignedAnswer, type SignedObserve, type SignedTransform } from './extension-roster.js'
import { defaultTextsRoot, extensionTextsDir, loadTexts, type LoadedTexts } from './extension-texts.js'
import { ExtensionTimings, roundMs, slowThresholdMs, type ExtensionTimingRow, type ExtensionTimingSample } from './extension-timings.js'

export type ExtensionExports = Readonly<Record<string, unknown>>

export interface ExtensionDefinition {
  readonly manifest: ExtensionManifest
  activate(api: ExtensionApi): ExtensionExports | void | Promise<ExtensionExports | void>
}

export function defineExtension(definition: ExtensionDefinition): ExtensionDefinition {
  return definition
}

export type LoadableExtension = ExtensionDefinition | ProtocolExtension

export interface LaunchRequest {
  readonly id: string
  readonly file: string
  readonly seat: number
  readonly mayTakeOver: (stage: AnswerStage) => boolean
  readonly known?: ManifestOnWire
  readonly onChange?: () => void
}

export interface LaunchedExtension {
  readonly manifest: ExtensionManifest
  readonly onWire: ManifestOnWire
  readonly replaces: readonly NamedExtension[]
  readonly ended: Promise<ExtensionEnd>
  isRunning(): boolean
  hold(): Promise<() => void>
  output(): string
  fault(): string | null
  takesOver(): readonly AnswerStage[]
  install(): Promise<void>
  stop(): Promise<void>
}

export interface StageContext {
  readonly sessionId: string
  readonly spaceId: string
  readonly runId: string | null
  readonly providerId: string
  readonly signal: AbortSignal
  readonly log: Logger
  readonly recordStageChange?: (change: { readonly stage: Stage; readonly by: string; readonly fields: readonly string[] }) => void
}

export type TransformFn<S extends Stage> = (data: Readonly<StageData[S]>, ctx: StageContext) => Patch<S> | undefined | Promise<Patch<S> | undefined>
export type ObserveFn<S extends Stage> = (data: Readonly<StageData[S]>, ctx: StageContext) => void | Promise<void>
export type AnswerFn<S extends AnswerStage> = (data: Readonly<StageData[S]>, ctx: StageContext) => StageAnswer<S> | undefined | void | Promise<StageAnswer<S> | undefined | void>

export interface Answerer<S extends AnswerStage> {
  readonly id: string
  readonly name: string
  readonly options: AnswerOptions<S>
  answer(data: StageData[S], ctx: StageContext, asked?: { readonly byUser: boolean }): Promise<StageAnswer<S> | undefined>
}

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
    super(`扩展 ${extensionId} 在 ${stage} 时机出错:${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'StageTransformError'
  }
}

class ExtensionShortedError extends Error {
  constructor(readonly extensionId: string, readonly surface: ExtensionSurface) {
    super(`扩展 ${extensionId} 的 ${surface} 在熔断中`)
    this.name = 'ExtensionShortedError'
  }
}

export const OBSERVE_BUDGET_FALLBACK_MS = 30_000

export type ExtensionStatus = 'loaded' | 'active' | 'inactive' | 'unmet'

export type ContributeOutcome = { readonly kind: 'ok'; readonly change: ContributedChange } | { readonly kind: 'failed' }

export interface Contributor {
  readonly registration: object
  readonly by: string
  readonly name: string
  changesFor(sessionId: string): string
  ask(question: ContributeQuestion, ctx: StageContext): Promise<ContributeOutcome>
}

export interface ExtensionListRow {
  readonly id: string
  readonly name: string
  readonly provider: boolean
  readonly tier: ExtensionTier
  readonly status: ExtensionStatus
  readonly reason: string | null
  readonly health: ExtensionHealthRow
  readonly replacedBy: NamedExtension | null
  readonly memory?: ExtensionManifest['memory']
}

interface LoadedExtension {
  readonly definition: ExtensionDefinition
  readonly tier: ExtensionTier
  readonly seat: number
  readonly changes: ChangeCount
  status: ExtensionStatus
  reason: string | null
  hasRoutes: boolean
  exports: ExtensionExports
  readonly mayTakeOver: (stage: AnswerStage) => boolean
  readonly transforms: Map<Stage, SignedTransform[]>
  readonly observes: Map<Stage, SignedObserve[]>
  readonly answers: Map<Stage, SignedAnswer[]>
  readonly disposers: Array<() => void | Promise<void>>
  queue: Promise<void>
  stopping: Promise<void>
}

type CallOutcome<Value> =
  | { readonly kind: 'ok'; readonly value: Value }
  | { readonly kind: 'failed'; readonly error: unknown }
  | { readonly kind: 'skipped' }

export interface ExtensionHostOptions {
  readonly clock: Clock
  readonly log: Logger
  readonly activateBudgetMs?: number
  readonly files?: FileAccess
  readonly capabilities?: readonly string[]
  readonly signals?: SignalEmitter
  readonly store?: Storage
  readonly textsRoot?: string
  readonly ownProcessFile?: (extensionId: string) => string | null
}

export class ExtensionHost {
  private readonly extensions = new Map<string, LoadedExtension>()
  private activationOrder: string[] = []
  private readonly roster = new StageRoster<LoadedExtension>((id) => this.extensions.get(id))
  private readonly replacements: ExtensionReplacements
  private readonly clock: Clock
  private readonly log: Logger
  private readonly activateBudgetMs: number
  private readonly files: FileAccess
  private readonly capabilities: ReadonlySet<string>
  private collections: ExtensionCollections | null = null
  private readonly health: ExtensionHealth
  private readonly timings = new ExtensionTimings()
  private readonly signals: SignalEmitter | null
  private readonly store: Storage | null
  private readonly textsRoot: string
  private readonly ownProcessFile: (extensionId: string) => string | null
  private readonly arrivals = new Map<Promise<void>, string>()
  private readonly disabledBook = new Map<string, DisabledRecord>()
  private bookRead: Promise<void> | null = null
  private bookWrites: Promise<void> = Promise.resolve()

  constructor(options: ExtensionHostOptions) {
    this.clock = options.clock
    this.log = options.log.child('extension')
    this.activateBudgetMs = options.activateBudgetMs ?? 10_000
    this.files = options.files ?? nodeFileAccess
    this.capabilities = new Set(options.capabilities ?? [])
    this.health = new ExtensionHealth(options.clock)
    this.replacements = new ExtensionReplacements({ members: this.extensions, isArriving: (id) => [...this.arrivals.values()].includes(id), activate: (id) => this.activate(id), deactivate: (id) => this.deactivate(id), log: this.log })
    this.signals = options.signals ?? null
    this.store = options.store ?? null
    this.textsRoot = options.textsRoot ?? defaultTextsRoot()
    this.ownProcessFile = options.ownProcessFile ?? (() => null)
  }

  bindCollections(collections: ExtensionCollections): void {
    this.collections = collections
  }

  load(loadable: readonly LoadableExtension[], tier: ExtensionTier, { seat = 0, mayTakeOver = () => true }: { readonly seat?: number; readonly mayTakeOver?: LoadedExtension['mayTakeOver'] } = {}): void {
    const definitions = loadable.map((definition) => ('speaks' in definition ? this.spoken(definition) : definition))
    const manifests = definitions.map((d) => d.manifest)
    const seen = new Set<string>()
    const channelOwners = new Map([...this.extensions.values()].flatMap((e) => (e.definition.manifest.channels ?? []).map((channel) => [channel, e.definition.manifest.id] as const)))
    for (const manifest of manifests) {
      if (!EXTENSION_ID_PATTERN.test(manifest.id)) throw new ExtensionLoadError(`扩展 id 不合法:${manifest.id}(小写字母开头,只许小写字母、数字、连字符)`)
      if (Object.hasOwn(manifest, 'tier')) throw new ExtensionLoadError(`扩展 ${manifest.id} 的清单里写了档位:档位由装载来源决定,清单不能自报`)
      if (this.extensions.has(manifest.id) || seen.has(manifest.id)) throw new ExtensionLoadError(`扩展 id 重复:${manifest.id}`)
      seen.add(manifest.id)
      for (const stage of Object.keys(manifest.stages ?? {})) {
        if (!(stage in STAGES)) throw new ExtensionLoadError(`扩展 ${manifest.id} 的清单声明了不存在的阶段 ${stage}`)
      }
      for (const channel of manifest.channels ?? []) {
        if (!EXTENSION_ID_PATTERN.test(channel)) throw new ExtensionLoadError(`扩展 ${manifest.id} 声明的渠道 id 不合法:${channel}(小写字母开头,只许小写字母、数字、连字符)`)
        const owner = channelOwners.get(channel)
        if (owner !== undefined) throw new ExtensionLoadError(`渠道 ${channel} 声明了两次(${owner} 与 ${manifest.id}):一个渠道只归一只扩展、只声明一次`)
        channelOwners.set(channel, manifest.id)
      }
    }
    const all = [...this.seated(), ...manifests.map((manifest) => ({ manifest, seat }))].sort((a, b) => a.seat - b.seat).map(({ manifest }) => manifest)
    const activationOrder = orderByDependencies(all)
    this.roster.arrange(all)
    this.activationOrder = activationOrder
    for (const definition of definitions) {
      this.extensions.set(definition.manifest.id, {
        definition, tier, seat, mayTakeOver, changes: new ChangeCount(), status: 'loaded', reason: null, hasRoutes: false, exports: {}, transforms: new Map(), observes: new Map(), answers: new Map(), disposers: [], queue: Promise.resolve(), stopping: Promise.resolve(),
      })
    }
  }

  private seated(): { readonly manifest: ExtensionManifest; readonly seat: number }[] {
    return [...this.extensions.values()].map(({ definition: { manifest }, seat }) => ({ manifest, seat })).sort((a, b) => a.seat - b.seat)
  }

  private spoken(definition: ProtocolExtension): ExtensionDefinition {
    const { manifest } = definition
    const open = (): ExtensionLine => this.lineTo(definition)
    return manifest.provides === undefined ? overProtocol(manifest, this.clock, open) : new OnDemandExtension({ manifest, clock: this.clock, open, tryFirst: true, onChange: () => undefined })
  }

  private lineTo(definition: ProtocolExtension): ExtensionLine {
    const { id } = definition.manifest
    const file = this.ownProcessFile(id)
    return file === null ? memoryLine(definition) : this.childOf(id, file, true)
  }

  private childOf(id: string, file: string, manifestInFull: boolean): ExtensionChild {
    const { processes } = this.requireCollections()
    return new ExtensionChild({ id, file, manifestInFull, clock: this.clock, log: this.log.child(id), trackGroup: (pgid) => processes.trackGroup(pgid) })
  }

  async launch({ id, file, seat, mayTakeOver, known, onChange = () => undefined }: LaunchRequest, launchedBy: string): Promise<LaunchedExtension> {
    const first = known === undefined ? this.childOf(id, file, false) : null
    const landed = this.expectArrival(id)
    const { onWire, manifest, replaces } = await (async () => {
      const onWire = known ?? await first!.manifest()
      const manifest = manifestFrom(onWire)
      return { onWire, manifest, replaces: this.replacements.check(manifest, launchedBy) }
    })().catch(async (err: unknown) => {
      landed()
      await first?.close()
      throw err
    })
    const children = { waiting: first, last: first }
    const open = (): ExtensionChild => {
      const child = children.waiting ?? this.childOf(id, file, false)
      children.waiting = null
      children.last = child
      return child
    }
    const onDemand = manifest.provides === undefined ? null : new OnDemandExtension({ manifest, clock: this.clock, open, tryFirst: known === undefined, onChange })
    const definition = onDemand ?? overProtocol(manifest, this.clock, open)
    const mine = (): LoadedExtension | undefined => {
      const extension = this.extensions.get(id)
      return extension?.definition === definition ? extension : undefined
    }
    return {
      manifest,
      onWire,
      replaces,
      ended: onDemand?.ended ?? first!.ended,
      isRunning: () => onDemand?.isRunning() ?? true,
      hold: () => onDemand?.hold() ?? Promise.resolve(() => undefined),
      output: () => children.last?.output() ?? '',
      fault: () => mine()?.reason ?? null,
      takesOver: () => [...(mine()?.answers ?? [])].flatMap(([stage, signed]) => (signed.some(isGlobal) ? [stage as AnswerStage] : [])),
      install: () => this.install(definition, { seat, mayTakeOver }).finally(async () => {
        landed()
        await this.replacements.settle()
      }),
      stop: async () => {
        landed()
        if (mine() !== undefined) await this.uninstall(id)
        await this.replacements.settle()
        await onDemand?.close()
        await children.last?.close()
      },
    }
  }

  private expectArrival(id: string): () => void {
    const landing: { land: () => void } = { land: () => undefined }
    const arrival = new Promise<void>((resolve) => { landing.land = resolve })
    this.arrivals.set(arrival, id)
    return () => {
      this.arrivals.delete(arrival)
      landing.land()
    }
  }

  private async install(definition: ExtensionDefinition, place: Pick<LaunchRequest, 'seat' | 'mayTakeOver'>): Promise<void> {
    const { id } = definition.manifest
    this.load([definition], 'user', place)
    const extension = this.require(id)
    const unmet = this.unmetReason(extension)
    try {
      if (unmet !== null) throw new ExtensionLoadError(unmet)
      if (definition.manifest.settings !== undefined) extension.disposers.push(this.requireCollections().settings.register(id, definition.manifest.settings))
      await this.replacements.take(definition.manifest)
      await this.activate(id)
    } catch (err) {
      await this.uninstall(id)
      throw err
    }
    this.requireCollections().sessions.invalidate()
  }

  private async uninstall(id: string): Promise<void> {
    const extension = this.require(id)
    await extension.stopping
    await this.retire(extension)
    this.extensions.delete(id)
    this.activationOrder = this.activationOrder.filter((other) => other !== id)
    this.roster.arrange(this.seated().map(({ manifest }) => manifest))
    this.health.clear(id)
    if (this.disabledBook.delete(id)) await this.writeHealthBook()
    this.requireCollections().sessions.invalidate()
  }

  private requireCollections(): ExtensionCollections {
    if (this.collections === null) throw new ExtensionLoadError('集合还没绑定:装配要在 activateAll 之前调 bindCollections')
    return this.collections
  }

  async activateAll(): Promise<void> {
    await this.readHealthBook()
    for (const id of this.activationOrder) {
      const extension = this.extensions.get(id)
      if (!extension || extension.status !== 'loaded') continue
      const disabled = extension.tier === 'user' ? this.disabledBook.get(id) : undefined
      if (disabled !== undefined) {
        this.health.markDisabled(id, disabled.reason)
        extension.status = 'inactive'
        extension.reason = disabled.reason
        this.log.warn('extension stays disabled by failures', { ext: id, reason: disabled.reason })
        continue
      }
      const unmet = this.unmetReason(extension)
      if (unmet !== null) {
        extension.status = 'unmet'
        extension.reason = unmet
        this.log.warn('extension not activated', { ext: id, reason: unmet })
        continue
      }
      await this.activate(id)
      await this.replacements.started(id)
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
    const texts = await this.loadTexts(id, extension.definition.manifest.texts ?? [])
    extension.disposers.push(() => texts.dispose())
    const api = createExtensionApi({
      id,
      name: extension.definition.manifest.name,
      family: extension.definition.manifest.family,
      log: this.log.child(id),
      clock: this.clock,
      files: this.files,
      texts,
      storageKinds: extension.definition.manifest.storage?.kinds ?? [],
      settingsDeclared: extension.definition.manifest.settings !== undefined,
      channels: extension.definition.manifest.channels ?? [],
      registerTransform: (stage, signed) => this.roster.sign(extension, extension.transforms, stage, signed),
      registerObserve: (stage, signed) => this.roster.sign(extension, extension.observes, stage, signed),
      registerAnswer: (stage, signed) => this.roster.sign(extension, extension.answers, stage, signed),
      noteChanged: (sessionId) => { extension.changes.add(sessionId) },
      isActive: (other) => this.extensions.get(other)?.status === 'active',
      exportsOf: (other) => this.exportsOf(other),
      launch: (input) => this.launch(input, id),
      onDispose: (fn) => { extension.disposers.push(fn) },
      guardRoutes: (routes) => this.guardRoutes(extension, routes),
      collections: () => this.requireCollections(),
    })
    const controller = new AbortController()
    const result = await this.withBudget(() => Promise.resolve(extension.definition.activate(api)), this.activateBudgetMs, controller)
    extension.exports = result ?? {}
    extension.status = 'active'
    extension.reason = null
    this.roster.rewrite()
  }

  private async loadTexts(id: string, names: readonly string[]): Promise<LoadedTexts> {
    try {
      return await loadTexts({
        dir: extensionTextsDir(this.textsRoot, id),
        names,
        files: this.files,
        log: this.log.child(id),
        onChanged: () => { this.collections?.sessions.invalidate() },
      })
    } catch (err) {
      throw new ExtensionLoadError(`扩展 ${id} 的文字文件没读到:${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async deactivate(id: string): Promise<void> {
    const extension = this.require(id)
    if (extension.status !== 'active') return
    await extension.queue
    await this.retire(extension)
  }

  private async retire(extension: LoadedExtension): Promise<void> {
    extension.status = 'inactive'
    this.roster.rewrite()
    const { id } = extension.definition.manifest
    for (const dispose of extension.disposers.splice(0).reverse()) {
      try {
        await dispose()
      } catch (err) {
        this.log.warn('extension dispose failed', { ext: id, err })
      }
    }
    extension.transforms.clear()
    extension.observes.clear()
    extension.answers.clear()
    extension.exports = {}
  }

  async dispose(): Promise<void> {
    this.replacements.close()
    for (const id of [...this.activationOrder].reverse()) await this.deactivate(id)
  }

  exportsOf(id: string): ExtensionExports {
    const extension = this.require(id)
    if (extension.status !== 'active') throw new ExtensionLoadError(`扩展 ${id} 没有激活,拿不到它的 exports`)
    return extension.exports
  }

  list(): ExtensionListRow[] {
    return [...this.extensions.values()].map((e) => this.rowOf(e))
  }

  timingRows(): ExtensionTimingRow[] {
    return this.timings.rows()
  }

  async enable(id: string): Promise<ExtensionListRow> {
    const extension = this.extensions.get(id)
    if (extension === undefined) throw new ContractError('EXTENSION_NOT_FOUND', `没有这只扩展:${id}`)
    if (!this.health.isDisabled(id)) {
      throw new ContractError('EXTENSION_NOT_DISABLED', extension.tier === 'builtin' ? `${id} 是内置扩展,内置扩展从不被熔断停用` : `${id} 没有被熔断停用`)
    }
    await extension.stopping
    this.health.clear(id)
    if (this.disabledBook.delete(id)) await this.writeHealthBook()
    extension.status = 'loaded'
    extension.reason = null
    const unmet = this.unmetReason(extension)
    if (unmet === null) await this.activate(id)
    else {
      extension.status = 'unmet'
      extension.reason = unmet
    }
    this.log.info('extension enabled after failures', { ext: id })
    this.emitHealth(extension, { change: 'enabled', surface: null, until: null, reason: null })
    return this.rowOf(extension)
  }

  async transform<S extends TransformStage>(stage: S, data: StageData[S], ctx: StageContext): Promise<StageData[S]> {
    const spec = STAGES[stage]
    let current = Object.freeze({ ...data }) as unknown as StageData[S]
    const writtenBy: WrittenBy = new Map()
    for (const { id, signed: { fn }, extension } of this.roster.transforms(stage, ctx.providerId)) {
      const outcome = await this.runTransform(extension, stage, fn, current, ctx)
      if (outcome.kind === 'skipped') continue
      if (outcome.kind === 'ok') {
        current = this.applyPatch(stage, current, outcome.value, writtenBy, extension, ctx)
        continue
      }
      if (spec.onFail === 'fail') throw new StageTransformError(stage, id, outcome.error)
      if (spec.onFail === 'veto') {
        current = this.applyVeto(stage, current, id, outcome.error, writtenBy)
        ctx.recordStageChange?.({ stage, by: id, fields: ['veto'] })
      }
    }
    if (spec.modes.includes('observe')) this.observe(stage, current, ctx)
    return current
  }

  transformSync<S extends 'settings' | 'memory'>(stage: S, data: StageData[S], ctx: StageContext, writtenBy: WrittenBy = new Map()): StageData[S] {
    const spec = STAGES[stage]
    const surface: ExtensionSurface = `transform:${stage}`
    let current = Object.freeze({ ...data }) as unknown as StageData[S]
    for (const { id, signed: { fn }, extension } of this.roster.transforms(stage, ctx.providerId)) {
      if (this.health.admit(id, surface) !== 'run') continue
      const started = this.clock.monotonic()
      let patch: Patch<S> | undefined | Promise<Patch<S> | undefined>
      try {
        patch = fn(current, ctx)
      } catch (err) {
        this.noteTiming({ id, surface, budgetMs: spec.budgetMs, ms: this.clock.monotonic() - started, waitMs: null, overBudget: false }, ctx)
        this.log.warn('extension transform failed', { ext: id, stage, err })
        this.failed(extension, surface, err)
        continue
      }
      const elapsed = this.clock.monotonic() - started
      const overBudget = elapsed > spec.budgetMs
      this.noteTiming({ id, surface, budgetMs: spec.budgetMs, ms: elapsed, waitMs: null, overBudget }, ctx)
      if (patch instanceof Promise) {
        void patch.catch(() => undefined)
        this.log.warn('extension transform must be synchronous', { ext: id, stage })
        this.failed(extension, surface, new Error(`${stage} 的变换要同步返回,不能返回 Promise`))
        continue
      }
      if (overBudget) {
        this.log.warn('extension transform over budget', { ext: id, stage, ms: roundMs(elapsed), budgetMs: spec.budgetMs })
        this.failed(extension, surface, new BudgetExceededError(spec.budgetMs))
        continue
      }
      this.succeeded(extension, surface)
      current = this.applyPatch(stage, current, patch, writtenBy, extension, ctx)
    }
    if (spec.modes.includes('observe')) this.observe(stage, current, ctx)
    return current
  }

  contributors(chosenProvider: () => string): readonly Contributor[] {
    const providerId = this.roster.asksProvider('contribute') ? chosenProvider() : ''
    return this.roster.transforms('contribute', providerId).map(({ id, signed, extension }) => ({
      registration: signed, by: id, name: extension.definition.manifest.name, changesFor: (sessionId) => extension.changes.for(sessionId),
      ask: async (question, ctx) => {
        const answer = { change: contributedChange(null) }
        const asked: TransformFn<Stage> = async (data, given) => {
          answer.change = contributedChange(await signed.fn(data, given))
          return undefined
        }
        const unchanged = { tools: {}, model: { providerId: question.settings.providerId, modelId: question.settings.modelId }, thinking: question.settings.thinking ?? 'off', values: {}, system: appendable<never>(), turn: appendable<never>() } as const
        const outcome = await this.runTransform(extension, 'contribute', asked, Object.freeze({ ...question, ...unchanged }), ctx)
        return outcome.kind === 'ok' ? { kind: 'ok', change: answer.change } : { kind: 'failed' }
      },
    }))
  }

  answerer<S extends AnswerStage>(stage: S, providerId: string): Answerer<S> | null {
    const surface: ExtensionSurface = `answer:${stage}`
    const entry = this.roster.answers(stage, providerId).find(({ id, extension: { mayTakeOver }, signed }) => !this.health.isDisabled(id) && (!isGlobal(signed) || mayTakeOver(stage)))
    if (entry === undefined) return null
    const { id, extension, signed: { fn, options } } = entry
    return {
      id, name: extension.definition.manifest.name, options,
      answer: async (data, ctx, { byUser } = { byUser: false }) => {
        const outcome = await this.run(extension, surface, STAGES[stage].budgetMs, ctx, async (given) => (await fn(Object.freeze({ ...data }), given)) ?? undefined, byUser)
        if (outcome.kind === 'ok') return outcome.value
        throw new StageTransformError(stage, id, outcome.kind === 'failed' ? outcome.error : new Error('这只扩展停用了'))
      },
    }
  }

  arriving(): Promise<unknown> | null {
    return this.arrivals.size === 0 ? null : Promise.allSettled([...this.arrivals.keys()])
  }

  notYetArrived(): readonly string[] {
    return [...this.arrivals.values()].filter((id) => this.extensions.get(id)?.status !== 'active')
  }

  nameOf(id: string): string {
    return this.extensions.get(id)?.definition.manifest.name ?? id
  }

  observe<S extends Stage>(stage: S, data: StageData[S], ctx: StageContext): void {
    const frozen = Object.freeze({ ...data }) as unknown as StageData[S]
    const budgetMs = Number.isFinite(STAGES[stage].budgetMs) ? STAGES[stage].budgetMs : OBSERVE_BUDGET_FALLBACK_MS
    const surface: ExtensionSurface = `observe:${stage}`
    const enqueuedAt = this.clock.monotonic()
    for (const { id, signed: { fn }, extension } of this.roster.observes(stage, ctx.providerId)) {
      extension.queue = extension.queue.then(async () => {
        if (extension.status !== 'active' || this.health.admit(id, surface) !== 'run') return
        const controller = linkedController(ctx.signal)
        const started = this.clock.monotonic()
        let overBudget = false
        try {
          await this.withBudget(() => Promise.resolve(fn(frozen, { ...ctx, signal: controller.signal })), budgetMs, controller)
          this.succeeded(extension, surface)
        } catch (err) {
          overBudget = err instanceof BudgetExceededError
          this.log.warn('extension observe failed', { ext: id, stage, err })
          this.failed(extension, surface, err)
        } finally {
          controller.unlink()
          this.noteTiming({ id, surface, budgetMs, ms: this.clock.monotonic() - started, waitMs: started - enqueuedAt, overBudget }, ctx)
        }
      })
    }
  }

  async settled(): Promise<void> {
    const extensions = [...this.extensions.values()]
    await Promise.all(extensions.map((e) => e.queue))
    await Promise.all(extensions.map((e) => e.stopping))
    await this.bookWrites
  }

  private async runTransform<S extends TransformStage>(extension: LoadedExtension, stage: S, fn: TransformFn<Stage>, current: StageData[S], ctx: StageContext): Promise<CallOutcome<Patch<S> | undefined>> {
    return this.run(extension, `transform:${stage}`, STAGES[stage].budgetMs, ctx, async (given) => (await fn(current, given)) as Patch<S> | undefined)
  }

  private async run<Value>(extension: LoadedExtension, surface: ExtensionSurface, budgetMs: number, ctx: StageContext, call: (given: StageContext) => Promise<Value>, byUser = false): Promise<CallOutcome<Value>> {
    const id = extension.definition.manifest.id
    const admission = byUser ? 'run' : this.health.admit(id, surface)
    if (admission === 'disabled') return { kind: 'skipped' }
    if (admission === 'shorted') return { kind: 'failed', error: new ExtensionShortedError(id, surface) }
    const controller = linkedController(ctx.signal)
    const started = this.clock.monotonic()
    try {
      const value = await this.withBudget(() => call({ ...ctx, signal: controller.signal }), budgetMs, controller)
      this.noteTiming({ id, surface, budgetMs, ms: this.clock.monotonic() - started, waitMs: null, overBudget: false }, ctx)
      this.succeeded(extension, surface)
      return { kind: 'ok', value }
    } catch (err) {
      const ms = this.clock.monotonic() - started
      this.noteTiming({ id, surface, budgetMs, ms, waitMs: null, overBudget: err instanceof BudgetExceededError }, ctx)
      this.log.warn('extension call failed', { ext: id, surface, ms: roundMs(ms), err })
      if (!byUser && !(surface.startsWith('answer:') && ctx.signal.aborted)) this.failed(extension, surface, err)
      return { kind: 'failed', error: err }
    } finally {
      controller.unlink()
    }
  }

  private noteTiming(sample: ExtensionTimingSample, ctx: StageContext): void {
    this.timings.record(sample)
    if (sample.overBudget || sample.ms < slowThresholdMs(sample.budgetMs)) return
    this.log.info('extension slow', {
      ext: sample.id,
      surface: sample.surface,
      ms: roundMs(sample.ms),
      budgetMs: Number.isFinite(sample.budgetMs) ? sample.budgetMs : null,
      waitMs: sample.waitMs === null ? null : roundMs(sample.waitMs),
      sessionId: ctx.sessionId,
      runId: ctx.runId,
    })
  }

  private guardRoutes(extension: LoadedExtension, routes: Hono): Hono {
    const id = extension.definition.manifest.id
    extension.hasRoutes = true
    const guarded = new Hono()
    for (const path of new Set(routes.routes.map((route) => route.path))) {
      guarded.use(path, async (c, next) => {
        const admission = this.health.admit(id, 'http')
        if (admission !== 'run') {
          throw new ContractError('EXTENSION_UNAVAILABLE', admission === 'shorted' ? `扩展 ${id} 的路由在熔断中,稍后再试` : `扩展 ${id} 已被熔断停用,extensions.enable 恢复`)
        }
        try {
          await next()
        } catch (err) {
          this.failed(extension, 'http', err)
          throw err
        }
        if (c.res.status >= 500) this.failed(extension, 'http', c.error ?? new Error(`HTTP ${c.res.status}`))
        else this.succeeded(extension, 'http')
      })
    }
    guarded.route('/', routes)
    return guarded
  }

  private succeeded(extension: LoadedExtension, surface: ExtensionSurface): void {
    this.noteHealth(extension, this.health.succeeded(extension.definition.manifest.id, surface))
  }

  private failed(extension: LoadedExtension, surface: ExtensionSurface, err: unknown): void {
    this.noteHealth(extension, this.health.failed(extension.definition.manifest.id, extension.tier, surface, err))
  }

  private noteHealth(extension: LoadedExtension, change: HealthChange | null): void {
    if (change === null) return
    const id = extension.definition.manifest.id
    if (change.change === 'recovered') this.log.info('extension surface recovered', { ext: id, surface: change.surface })
    if (change.change === 'shorted') this.log.warn('extension surface shorted', { ext: id, surface: change.surface, until: change.until, reason: change.reason })
    if (change.change === 'disabled') {
      this.log.warn('extension disabled by failures', { ext: id, tier: extension.tier, surface: change.surface, reason: change.reason })
      extension.stopping = this.stopForHealth(extension, change.reason ?? '')
    }
    this.emitHealth(extension, change)
  }

  private emitHealth(extension: LoadedExtension, change: HealthChange): void {
    this.signals?.emit('extension.health', { id: extension.definition.manifest.id, tier: extension.tier, ...change })
  }

  private async stopForHealth(extension: LoadedExtension, reason: string): Promise<void> {
    const id = extension.definition.manifest.id
    extension.reason = reason
    await this.deactivate(id)
    if (extension.tier !== 'user') return
    this.disabledBook.set(id, { reason, at: this.clock.now() })
    await this.writeHealthBook()
  }

  private readHealthBook(): Promise<void> {
    const store = this.store
    if (store === null) return Promise.resolve()
    this.bookRead ??= store.readJson(store.pathOf('extension-health.json')).then(
      (raw) => {
        const book = parseHealthBook(raw)
        if (book === null) this.log.warn('extension health book malformed, ignored', { file: store.pathOf('extension-health.json') })
        for (const [id, record] of book ?? []) this.disabledBook.set(id, record)
      },
      (err: unknown) => { this.log.warn('extension health book unreadable, ignored', { err }) },
    )
    return this.bookRead
  }

  private writeHealthBook(): Promise<void> {
    const store = this.store
    if (store === null) return Promise.resolve()
    this.bookWrites = this.bookWrites
      .then(() => store.writeJson(store.pathOf('extension-health.json'), { version: 1, disabled: Object.fromEntries(this.disabledBook) }))
      .catch((err: unknown) => { this.log.warn('extension health book write failed', { err }) })
    return this.bookWrites
  }

  private rowOf(extension: LoadedExtension): ExtensionListRow {
    const manifest = extension.definition.manifest
    return { id: manifest.id, name: manifest.name, provider: manifest.provider === true, tier: extension.tier, status: extension.status, reason: extension.reason, health: this.health.row(manifest.id), replacedBy: this.replacements.holderOf(manifest.id), ...(manifest.memory === undefined ? {} : { memory: manifest.memory }) }
  }

  private applyPatch<S extends Stage>(stage: S, current: StageData[S], patch: Patch<S> | undefined, writtenBy: WrittenBy, extension: LoadedExtension, ctx: StageContext): StageData[S] {
    if (patch === undefined) return current
    const id = extension.definition.manifest.id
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
