import { createHash } from 'node:crypto'
import type { FoldedMeta } from '@onething/contract/session-fold'
import { appendable, type BackgroundCommandFact, type MemoryStage, type SessionTask, type SettingsStage, type TaskIdentity, type TaskMemory, type TaskOpen, type TaskSettings, type ThinkingLevel } from '@onething/contract/stages'
import type { ExtensionHost, StageContext } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { Toolkit } from '@onething/backend-next/toolkit'

export interface TaskInputs {
  readonly meta: FoldedMeta
  readonly ext: Readonly<Record<string, unknown>>
  readonly defaults: { readonly providerId: string; readonly modelId: string }
  readonly extensionsRevision: string
  readonly sessionRevision: number
  readonly tools: readonly string[]
  readonly loadedTools: readonly string[]
  readonly yolo: boolean
  readonly background: readonly BackgroundCommandFact[]
}

export type ThinkingOf = (spaceId: string, providerId: string, modelId: string) => ThinkingLevel | null

export interface SessionTaskStateOptions {
  readonly stages: ExtensionHost
  readonly toolkit: Pick<Toolkit, 'withLoaded'>
  readonly thinking: ThinkingOf
  readonly log: Logger
  readonly onChanged?: (task: SessionTask) => void
}

export function hashInputs(inputs: TaskInputs): string {
  return createHash('sha256').update(stableJson(inputs)).digest('hex').slice(0, 16)
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export class SessionTaskState {
  private last: SessionTask | null = null
  private lastSources: ReadonlyMap<string, string> = new Map()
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

  private compute(inputs: TaskInputs, inputsHash: string): SessionTask {
    const { meta, ext } = inputs
    const identity: TaskIdentity = { id: meta.id, parentId: meta.parentSessionId ?? null, spaceId: meta.spaceId, kind: meta.kind, ordinal: meta.ordinal ?? null, channel: meta.channel ?? null }
    const context: StageContext = { sessionId: meta.id, spaceId: meta.spaceId, runId: null, signal: new AbortController().signal, log: this.options.log }
    const writtenBy = new Map<string, string>()
    const { settings, pickedTools } = this.settingsOf(inputs, identity, context, writtenBy)
    const open: TaskOpen = { background: inputs.background }
    const memory = this.memoryOf({ identity, settings, pickedTools, open, ext, system: appendable(), turn: appendable() }, context, writtenBy)
    this.lastSources = new Map([...writtenBy].map(([field, id]) => [field, `ext:${id}`]))
    return Object.freeze({ identity, settings, open, memory, ext, inputsHash })
  }

  private settingsOf(inputs: TaskInputs, identity: TaskIdentity, context: StageContext, writtenBy: Map<string, string>): { readonly settings: TaskSettings; readonly pickedTools: readonly string[] } {
    const { meta, defaults } = inputs
    const base: SettingsStage = {
      identity, ext: inputs.ext, workdir: meta.workdir, yolo: inputs.yolo,
      providerId: meta.providerId ?? defaults.providerId, modelId: meta.modelId ?? defaults.modelId,
      thinking: null, executor: 'local', systemPrompt: { mode: 'compose' }, flags: {}, tools: inputs.tools,
    }
    const picked = this.options.stages.transformSync('settings', base, context, writtenBy)
    const surface = this.options.toolkit.withLoaded(picked.tools, inputs.loadedTools)
    if (surface.unknown.length > 0) this.options.log.warn('loaded tools are no longer registered', { sessionId: identity.id, unknown: surface.unknown })
    const providerId = meta.providerId ?? picked.providerId
    const modelId = meta.modelId ?? picked.modelId
    const settings = Object.freeze({
      workdir: picked.workdir, yolo: picked.yolo, providerId, modelId,
      thinking: picked.thinking ?? this.options.thinking(identity.spaceId, providerId, modelId),
      executor: picked.executor, systemPrompt: picked.systemPrompt, flags: picked.flags, tools: surface.tools,
    })
    return { settings, pickedTools: picked.tools }
  }

  private memoryOf(base: MemoryStage, context: StageContext, writtenBy: Map<string, string>): TaskMemory {
    const { system, turn } = this.options.stages.transformSync('memory', base, context, writtenBy)
    return Object.freeze({ system, turn })
  }
}
