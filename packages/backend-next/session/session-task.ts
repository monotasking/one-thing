import { createHash } from 'node:crypto'
import { ownModel, ownSettings, ownWorkdir, ownYolo, type FoldedMeta } from '@onething/contract/session-fold'
import { appendable, type CallFact, type MemoryStage, type ModelChoice, type OpenName, type SessionTask, type SettingPreset, type SettingSource, type SettingsStage, type TaskIdentity, type TaskMemory, type TaskOpen, type TaskSettings, type ThinkingLevel } from '@onething/contract/stages'
import type { SettingRow } from '@onething/contract/task'
import type { ExtensionHost, StageContext } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { ModelInfo } from '@onething/backend-next/provider'
import type { Toolkit } from '@onething/backend-next/toolkit'
import { THINKING_NAMES, type SessionSettings } from './session-settings.js'

export interface TaskInputs {
  readonly meta: FoldedMeta
  readonly ext: Readonly<Record<string, unknown>>
  readonly defaults: ModelChoice
  readonly extensionsRevision: string
  readonly sessionRevision: number
  readonly tools: readonly string[]
  readonly loadedTools: readonly string[]
  readonly projectYolo: boolean | null
  readonly calls: readonly CallFact[]
  readonly names: readonly OpenName[]
}

export type ThinkingOf = (spaceId: string, providerId: string, modelId: string) => ThinkingLevel | null

export interface SessionTaskStateOptions {
  readonly stages: ExtensionHost
  readonly toolkit: Pick<Toolkit, 'withLoaded' | 'resolve'>
  readonly thinking: ThinkingOf
  readonly modelInfo: (spaceId: string, providerId: string, modelId: string) => ModelInfo | null
  readonly settings: SessionSettings
  readonly log: Logger
  readonly onChanged?: (task: SessionTask) => void
}

interface Resolved<Value> {
  readonly value: Value
  readonly source: SettingSource
  readonly note: string | null
}

const SOURCES = {
  own: { kind: 'own', label: '会话自己填的' },
  'creation-default': { kind: 'creation-default', label: '新建时的缺省' },
  parent: { kind: 'parent', label: '项目的' },
  modelPage: { kind: 'model', label: '模型页里给这个模型设的' },
  modelDefault: { kind: 'model', label: '这个模型的缺省' },
  default: { kind: 'default', label: '缺省' },
} as const satisfies Record<string, SettingSource>

export function hashInputs(inputs: TaskInputs): string {
  return createHash('sha256').update(stableJson(inputs)).digest('hex').slice(0, 16)
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export class SessionTaskState {
  private last: SessionTask | null = null
  private lastSources: ReadonlyMap<string, string> = new Map()
  private lastRows: readonly SettingRow[] = []
  private recomputes = 0

  constructor(private readonly options: SessionTaskStateOptions) {}

  current(inputs: TaskInputs): SessionTask {
    const inputsHash = hashInputs(inputs)
    if (this.last !== null && this.last.inputsHash === inputsHash) return this.last
    const computed = this.compute(inputs, inputsHash)
    this.recomputes += 1
    const changed = this.last === null || stableJson(this.last) !== stableJson(computed)
    this.last = computed
    if (changed) this.options.onChanged?.(computed)
    return computed
  }

  recomputeCount(): number {
    return this.recomputes
  }

  sources(): ReadonlyMap<string, string> {
    return this.lastSources
  }

  settingRows(): readonly SettingRow[] {
    return this.lastRows
  }

  private compute(inputs: TaskInputs, inputsHash: string): SessionTask {
    const { meta, ext } = inputs
    const identity = identityOf(meta)
    const context: StageContext = { sessionId: meta.id, spaceId: meta.spaceId, runId: null, signal: new AbortController().signal, log: this.options.log }
    const writtenBy = new Map<string, string>()
    const { settings, pickedTools } = this.settingsOf(inputs, identity, context, writtenBy)
    const open: TaskOpen = { calls: inputs.calls, names: inputs.names }
    const memory = this.memoryOf({ identity, settings, pickedTools, open, ext, system: appendable(), turn: appendable() }, context, writtenBy)
    this.lastSources = new Map([...writtenBy].map(([field, id]) => [field, `ext:${id}`]))
    return Object.freeze({ identity, settings, open, memory, ext, inputsHash })
  }

  private settingsOf(inputs: TaskInputs, identity: TaskIdentity, context: StageContext, writtenBy: Map<string, string>): { readonly settings: TaskSettings; readonly pickedTools: readonly string[] } {
    const { meta, defaults } = inputs
    const own = ownSettings(meta)
    const chosen = ownModel(meta)
    const ownOrDefault = { providerId: chosen.providerId ?? defaults.providerId, modelId: chosen.modelId ?? defaults.modelId }
    const base: SettingsStage = {
      identity, ext: inputs.ext, own, model: ownOrDefault, executor: 'local', systemPrompt: { mode: 'compose' }, flags: {}, presets: {}, requiredTools: appendable(),
    }
    const { presets, requiredTools, executor, systemPrompt, flags } = this.options.stages.transformSync('settings', base, context, writtenBy)
    const model = settled(own.model === undefined ? undefined : ownOrDefault, presets.model, { value: defaults, source: SOURCES.default, note: null })
    const thinking = this.thinkingOf(identity, model.value, own.thinking as ThinkingLevel | undefined, presets.thinking)
    const yolo = yoloOf(meta, inputs.projectYolo)
    const workdir: Resolved<string | null> = { value: ownWorkdir(meta), source: identity.parentId !== null ? SOURCES.parent : ownWorkdir(meta) === null ? SOURCES.default : SOURCES.own, note: null }
    const tools = settled(own.tools as readonly string[] | undefined, presets.tools, { value: inputs.tools, source: SOURCES.default, note: null })
    const picked = this.options.toolkit.resolve(tools.value)
    if (picked.unknown.length > 0) this.options.log.warn('picked tools are not registered', { sessionId: identity.id, unknown: picked.unknown, from: tools.source.label })
    const pickedTools = [...new Set([...picked.tools, ...requiredTools])]
    const surface = this.options.toolkit.withLoaded(pickedTools, inputs.loadedTools)
    if (surface.unknown.length > 0) this.options.log.warn('loaded tools are no longer registered', { sessionId: identity.id, unknown: surface.unknown })
    const core: Readonly<Record<string, Resolved<unknown>>> = { model, thinking: thinking.shown, yolo, workdir, tools }
    const others = new Map(this.options.settings.list().filter(({ key }) => !Object.hasOwn(core, key)).map(({ key }) => [key, settled<unknown>(own[key], presets[key], { value: null, source: SOURCES.default, note: null })]))
    this.lastRows = this.rowsOf(core, others, own)
    const settings = Object.freeze({
      workdir: workdir.value, yolo: yolo.value, providerId: model.value.providerId, modelId: model.value.modelId, thinking: thinking.sent,
      executor, systemPrompt, flags, tools: surface.tools, values: Object.fromEntries([...others].map(([key, { value }]) => [key, value])),
    })
    return { settings, pickedTools }
  }

  private thinkingOf(identity: TaskIdentity, model: ModelChoice, own: ThinkingLevel | undefined, preset: SettingPreset<ThinkingLevel> | undefined): { readonly sent: ThinkingLevel | null; readonly shown: Resolved<ThinkingLevel | null> } {
    const declared = this.options.modelInfo(identity.spaceId, model.providerId, model.modelId)?.thinking
    const configured = this.options.thinking(identity.spaceId, model.providerId, model.modelId)
    const fallback: Resolved<ThinkingLevel | null> = configured === null
      ? { value: declared?.default ?? null, source: SOURCES.modelDefault, note: null }
      : { value: configured, source: SOURCES.modelPage, note: null }
    const wanted = settled<ThinkingLevel | null>(own, preset, fallback)
    if (wanted === fallback || wanted.value === null) return { sent: configured, shown: fallback }
    if (declared === undefined || declared.levels.includes(wanted.value)) return { sent: wanted.value, shown: wanted }
    return { sent: configured, shown: { ...fallback, note: `${wanted.source.label}是「${THINKING_NAMES[wanted.value]}」,${model.modelId} 没有这一档` } }
  }

  private rowsOf(core: Readonly<Record<string, Resolved<unknown>>>, others: ReadonlyMap<string, Resolved<unknown>>, own: Readonly<Record<string, unknown>>): readonly SettingRow[] {
    const registered = this.options.settings.list().map(({ key, label, summary }): SettingRow => {
      const { value, source, note } = core[key] ?? others.get(key) ?? { value: null, source: SOURCES.default, note: null }
      return { key, label, value, summary: value === null ? '没有' : summary(value), source, note }
    })
    const known = new Set(registered.map((row) => row.key))
    const orphans = Object.entries(own).filter(([key]) => !known.has(key)).map(([key, value]): SettingRow => ({ key, label: key, value, summary: JSON.stringify(value), source: SOURCES.own, note: '没有人登记这一格,现在不起作用' }))
    return [...registered, ...orphans]
  }

  private memoryOf(base: MemoryStage, context: StageContext, writtenBy: Map<string, string>): TaskMemory {
    const { system, turn } = this.options.stages.transformSync('memory', base, context, writtenBy)
    return Object.freeze({ system, turn })
  }
}

export function identityOf(meta: FoldedMeta): TaskIdentity {
  return { id: meta.id, parentId: meta.parentSessionId ?? null, spaceId: meta.spaceId, kind: meta.kind, ordinal: meta.ordinal ?? null, channel: meta.channel ?? null }
}

function settled<Value>(own: Value | undefined, preset: SettingPreset<Value> | undefined, fallback: Resolved<Value>): Resolved<Value> {
  if (preset?.insteadOfOwn !== undefined) return { value: preset.value, source: preset.from, note: preset.insteadOfOwn }
  if (own !== undefined) return { value: own, source: SOURCES.own, note: null }
  return preset === undefined ? fallback : { value: preset.value, source: preset.from, note: null }
}

export function yoloOf(meta: FoldedMeta, projectYolo: boolean | null): Resolved<boolean> {
  if (projectYolo !== null) return { value: projectYolo, source: SOURCES.parent, note: null }
  const by = meta.settings.yolo?.by
  return { value: ownYolo(meta), source: by === undefined ? SOURCES.default : by === 'user' ? SOURCES.own : SOURCES['creation-default'], note: null }
}
