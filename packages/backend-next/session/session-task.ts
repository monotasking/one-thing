import { ownModel, ownSettings, ownWorkdir, ownYolo, type FoldedMeta } from '@onething/contract/session-fold'
import { appendable, type CallFact, type MemoryStage, type ModelChoice, type OpenName, type SessionTask, type SettingPreset, type SettingSource, type SettingsStage, type TaskIdentity, type TaskMemory, type TaskOpen, type TaskSettings, type ThinkingLevel } from '@onething/contract/stages'
import type { ModelSwap } from '@onething/contract/session-records'
import type { SettingRow } from '@onething/contract/task'
import type { ExtensionHost, StageContext } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { ModelInfo } from '@onething/backend-next/provider'
import type { Toolkit } from '@onething/backend-next/toolkit'
import type { Contribution } from './session-contributions.js'
import { hashOf, stableJson } from './session-task-hash.js'
import { THINKING_NAMES, type SessionSettings } from './session-settings.js'

export interface TaskInputs {
  readonly meta: FoldedMeta
  readonly ext: Readonly<Record<string, unknown>>
  readonly defaults: ModelChoice
  readonly extensionsRevision: string
  readonly sessionRevision: number
  readonly tools: readonly string[]
  readonly projectYolo: boolean | null
  readonly calls: readonly CallFact[]
  readonly names: readonly OpenName[]
}

export type ThinkingOf = (spaceId: string, providerId: string, modelId: string) => ThinkingLevel | null

export interface SessionTaskStateOptions {
  readonly stages: ExtensionHost
  readonly toolkit: Pick<Toolkit, 'resolve'>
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
  return hashOf(inputs)
}

interface Prepared {
  readonly hash: string
  readonly stage: SettingsStage
  readonly writtenBy: ReadonlyMap<string, string>
}

interface AssembledSettings {
  readonly settings: TaskSettings
  readonly rows: readonly SettingRow[]
  readonly modelSwap: ModelSwap | null
}

const CONTRIBUTED_SEGMENT_ORDER = 500

export class SessionTaskState {
  private last: SessionTask | null = null
  private lastSources: ReadonlyMap<string, string> = new Map()
  private lastRows: readonly SettingRow[] = []
  private lastSwap: ModelSwap | null = null
  private prepared: Prepared | null = null
  private recomputes = 0

  constructor(private readonly options: SessionTaskStateOptions) {}

  current(inputs: TaskInputs, contributions: readonly Contribution[] = []): SessionTask {
    const prepared = this.preparedFor(inputs)
    const inputsHash = contributions.length === 0 ? prepared.hash : hashOf({ inputs: prepared.hash, contributions })
    if (this.last !== null && this.last.inputsHash === inputsHash) return this.last
    const computed = this.compute(inputs, inputsHash, prepared, contributions)
    this.recomputes += 1
    const changed = this.last === null || stableJson(this.last) !== stableJson(computed)
    this.last = computed
    if (changed) this.options.onChanged?.(computed)
    return computed
  }

  chosenModel(inputs: TaskInputs): ModelChoice {
    return this.chosenOf(inputs, this.preparedFor(inputs).stage).value
  }

  withoutContributions(inputs: TaskInputs): TaskSettings {
    return this.assemble(inputs, this.preparedFor(inputs).stage, []).settings
  }

  modelSwap(): ModelSwap | null {
    return this.lastSwap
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

  private preparedFor(inputs: TaskInputs): Prepared {
    const hash = hashInputs(inputs)
    if (this.prepared?.hash === hash) return this.prepared
    const { meta, defaults, ext } = inputs
    const own = ownSettings(meta)
    const base: SettingsStage = {
      identity: identityOf(meta), ext, own, model: ownOrDefault(meta, defaults), executor: 'local', systemPrompt: { mode: 'compose' }, flags: {}, presets: {}, requiredTools: appendable(),
    }
    const writtenBy = new Map<string, string>()
    this.prepared = { hash, stage: this.options.stages.transformSync('settings', base, this.contextOf(meta, base.model.providerId), writtenBy), writtenBy }
    return this.prepared
  }

  private contextOf(meta: FoldedMeta, providerId: string): StageContext {
    return { sessionId: meta.id, spaceId: meta.spaceId, runId: null, providerId, signal: new AbortController().signal, log: this.options.log }
  }

  private compute(inputs: TaskInputs, inputsHash: string, prepared: Prepared, contributions: readonly Contribution[]): SessionTask {
    const { meta, ext } = inputs
    const identity = identityOf(meta)
    const writtenBy = new Map(prepared.writtenBy)
    const { settings, rows, modelSwap } = this.assemble(inputs, prepared.stage, contributions)
    this.lastRows = rows
    this.lastSwap = modelSwap
    this.logOverridden(identity, contributions)
    const open: TaskOpen = { calls: inputs.calls, names: inputs.names }
    const memory = withContributedTexts(this.memoryOf({ identity, settings, open, ext, system: appendable(), turn: appendable() }, this.contextOf(meta, settings.providerId), writtenBy), contributions, writtenBy)
    this.lastSources = new Map([...writtenBy].map(([field, id]) => [field, `ext:${id}`]))
    return Object.freeze({ identity, settings, open, memory, ext, inputsHash })
  }

  private chosenOf({ meta, defaults }: TaskInputs, { own, presets }: SettingsStage): Resolved<ModelChoice> {
    return settled(own.model === undefined ? undefined : ownOrDefault(meta, defaults), presets.model, { value: defaults, source: SOURCES.default, note: null })
  }

  private assemble(inputs: TaskInputs, stage: SettingsStage, contributions: readonly Contribution[]): AssembledSettings {
    const { meta } = inputs
    const { identity, own, presets, requiredTools, executor, systemPrompt, flags } = stage
    const summaryOf = (key: string) => (value: unknown): string => this.options.settings.list().find((setting) => setting.key === key)?.summary(value) ?? String(value)
    const chosen = this.chosenOf(inputs, stage)
    const model = overlaid(chosen, given(contributions, ({ change }) => (change.model !== undefined && this.isKnownModel(identity, change.model) ? change.model : undefined)), summaryOf('model'))
    const thinking = this.thinkingOf(identity, model.value, own.thinking as ThinkingLevel | undefined, presets.thinking, given(contributions, ({ change }) => change.thinking), summaryOf('thinking'))
    const yolo = yoloOf(meta, inputs.projectYolo)
    const workdir: Resolved<string | null> = { value: ownWorkdir(meta), source: identity.parentId !== null ? SOURCES.parent : ownWorkdir(meta) === null ? SOURCES.default : SOURCES.own, note: null }
    const tools = settled(own.tools as readonly string[] | undefined, presets.tools, { value: inputs.tools, source: SOURCES.default, note: null })
    const picked = this.pickedTools(identity, tools, contributions)
    const toolsShown = overlaid(tools, given(contributions, ({ change }) => (change.tools === undefined ? undefined : picked.ids)), summaryOf('tools'))
    const core: Readonly<Record<string, Resolved<unknown>>> = { model, thinking: thinking.shown, yolo, workdir, tools: toolsShown }
    const others = new Map(this.options.settings.list().filter(({ key }) => !Object.hasOwn(core, key)).map(({ key, contributable, summary }) => [
      key, overlaid(settled<unknown>(own[key], presets[key], { value: null, source: SOURCES.default, note: null }), contributable === true ? given(contributions, ({ change }) => change.values?.[key]) : [], summary),
    ]))
    const settings = Object.freeze({
      workdir: workdir.value, yolo: yolo.value, providerId: model.value.providerId, modelId: model.value.modelId, thinking: thinking.sent,
      executor, systemPrompt, flags, tools: [...new Set([...picked.ids, ...requiredTools])].sort(), toolNames: picked.names, values: Object.fromEntries([...others].map(([key, { value }]) => [key, value])),
    })
    const swappedBy = model.source.kind === CONTRIBUTED ? model.source.label : null
    return { settings, rows: this.rowsOf(core, others, own), modelSwap: swappedBy === null || sameModel(model.value, chosen.value) ? null : { by: swappedBy, instead: chosen.value } }
  }

  private logOverridden(identity: TaskIdentity, contributions: readonly Contribution[]): void {
    for (const field of ['model', 'thinking'] as const) {
      const by = contributions.filter(({ change }) => change[field] !== undefined).map((contribution) => contribution.by)
      if (by.length > 1) this.options.log.info('contributed change was overridden', { sessionId: identity.id, field, overridden: by.slice(0, -1), kept: by.at(-1) })
    }
  }

  private isKnownModel(identity: TaskIdentity, { providerId, modelId }: ModelChoice): boolean {
    if (this.options.modelInfo(identity.spaceId, providerId, modelId) !== null) return true
    this.options.log.warn('contributed model is not in the list, ignored', { sessionId: identity.id, providerId, modelId })
    return false
  }

  private pickedTools(identity: TaskIdentity, chosen: Resolved<readonly string[]>, contributions: readonly Contribution[]): { readonly ids: readonly string[]; readonly names: readonly string[] } {
    const idsOf = (names: readonly string[], from: string): readonly string[] => {
      const { tools, unknown } = this.options.toolkit.resolve(names)
      if (unknown.length > 0) this.options.log.warn('picked tools are not registered', { sessionId: identity.id, unknown, from })
      return tools
    }
    return contributions.reduce(({ ids, names }, { name, change: { tools } }) => {
      if (tools === undefined) return { ids, names }
      const { set, add = [], remove = [] } = tools
      const removed = new Set(idsOf(remove, name))
      return {
        ids: [...new Set([...(set === undefined ? ids : idsOf(set, name)), ...idsOf(add, name)])].filter((id) => !removed.has(id)),
        names: [...new Set([...(set ?? names), ...add])].filter((id) => !remove.includes(id)),
      }
    }, { ids: idsOf(chosen.value, chosen.source.label), names: chosen.value })
  }

  private thinkingOf(identity: TaskIdentity, model: ModelChoice, own: ThinkingLevel | undefined, preset: SettingPreset<ThinkingLevel> | undefined, contributed: readonly Given<ThinkingLevel>[], summary: (value: ThinkingLevel) => string): { readonly sent: ThinkingLevel | null; readonly shown: Resolved<ThinkingLevel | null> } {
    const declared = this.options.modelInfo(identity.spaceId, model.providerId, model.modelId)?.thinking
    const configured = this.options.thinking(identity.spaceId, model.providerId, model.modelId)
    const fallback: Resolved<ThinkingLevel | null> = configured === null
      ? { value: declared?.default ?? null, source: SOURCES.modelDefault, note: null }
      : { value: configured, source: SOURCES.modelPage, note: null }
    const wanted = overlaid<ThinkingLevel | null>(settled<ThinkingLevel | null>(own, preset, fallback), contributed, (level) => (level === null ? '' : summary(level)))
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

const CONTRIBUTED = 'extension'

interface Given<Value> {
  readonly by: string
  readonly value: Value
}

function given<Value>(contributions: readonly Contribution[], pick: (contribution: Contribution) => Value | undefined): readonly Given<Value>[] {
  return contributions.flatMap((contribution) => {
    const value = pick(contribution)
    return value === undefined ? [] : [{ by: contribution.name, value }]
  })
}

function overlaid<Value>(under: Resolved<Value>, contributed: readonly Given<Value>[], summary: (value: Value) => string): Resolved<Value> {
  const last = contributed.at(-1)
  if (last === undefined) return under
  return { value: last.value, source: { kind: CONTRIBUTED, label: last.by }, note: under.source.kind === SOURCES.own.kind ? `你选的是 ${summary(under.value)}` : null }
}

function withContributedTexts(memory: TaskMemory, contributions: readonly Contribution[], writtenBy: Map<string, string>): TaskMemory {
  if (contributions.length === 0) return memory
  const system = contributions.flatMap(({ by, change }) => (change.system ?? []).map((segment) => ({ order: CONTRIBUTED_SEGMENT_ORDER, ...segment, id: ownedKey(by, segment.id) })))
  const turn = contributions.flatMap(({ by, change }) => (change.turn ?? []).map((block) => ({ ...block, key: ownedKey(by, block.key) })))
  for (const { by, change } of contributions) {
    for (const { id } of change.system ?? []) writtenBy.set(`system.${ownedKey(by, id)}`, by)
    for (const { key } of change.turn ?? []) writtenBy.set(`turn.${ownedKey(by, key)}`, by)
  }
  return Object.freeze({ system: [...memory.system, ...system], turn: [...memory.turn, ...turn] })
}

const ownedKey = (by: string, key: string): string => (key === by ? key : `${by}-${key}`)

export const sameModel = (a: ModelChoice, b: ModelChoice): boolean => a.providerId === b.providerId && a.modelId === b.modelId

function ownOrDefault(meta: FoldedMeta, defaults: ModelChoice): ModelChoice {
  const chosen = ownModel(meta)
  return { providerId: chosen.providerId ?? defaults.providerId, modelId: chosen.modelId ?? defaults.modelId }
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
