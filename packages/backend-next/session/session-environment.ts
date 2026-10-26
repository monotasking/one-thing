import { createHash } from 'node:crypto'
import type { FoldedMeta } from '@onething/contract/session-fold'
import { appendable, type BackgroundCommandFact, type SessionEnvironment, type ThinkingLevel } from '@onething/contract/stages'
import type { ExtensionHost } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { Toolkit } from '@onething/backend-next/toolkit'

export interface EnvironmentInputs {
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

export interface SessionEnvironmentStateOptions {
  readonly stages: ExtensionHost
  readonly toolkit: Pick<Toolkit, 'withLoaded'>
  readonly thinking: ThinkingOf
  readonly log: Logger
  readonly onChanged?: (environment: SessionEnvironment) => void
}

export function hashInputs(inputs: EnvironmentInputs): string {
  return createHash('sha256').update(stableJson(inputs)).digest('hex').slice(0, 16)
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export class SessionEnvironmentState {
  private last: SessionEnvironment | null = null
  private lastSources: ReadonlyMap<string, string> = new Map()
  private recomputes = 0

  constructor(private readonly options: SessionEnvironmentStateOptions) {}

  current(inputs: EnvironmentInputs): SessionEnvironment {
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

  private compute(inputs: EnvironmentInputs, inputsHash: string): SessionEnvironment {
    const base: SessionEnvironment = {
      sessionId: inputs.meta.id,
      spaceId: inputs.meta.spaceId,
      kind: inputs.meta.kind,
      workdir: inputs.meta.workdir,
      parentSessionId: inputs.meta.parentSessionId ?? null,
      ordinal: inputs.meta.ordinal ?? null,
      channel: inputs.meta.channel ?? null,
      yolo: inputs.yolo,
      background: inputs.background,
      ext: inputs.ext,
      inputsHash,
      providerId: inputs.meta.providerId ?? inputs.defaults.providerId,
      modelId: inputs.meta.modelId ?? inputs.defaults.modelId,
      thinking: null,
      executor: 'local',
      systemPrompt: { mode: 'compose' },
      flags: {},
      tools: inputs.tools,
      promptSystem: appendable(),
      promptTurn: appendable(),
    }
    const writtenBy = new Map<string, string>()
    const transformed = this.options.stages.transformSync('environment', base, {
      sessionId: inputs.meta.id,
      spaceId: inputs.meta.spaceId,
      runId: null,
      signal: new AbortController().signal,
      log: this.options.log,
    }, writtenBy)
    this.lastSources = new Map([...writtenBy].map(([field, id]) => [field, `ext:${id}`]))
    const surface = this.options.toolkit.withLoaded(transformed.tools, inputs.loadedTools)
    if (surface.unknown.length > 0) this.options.log.warn('loaded tools are no longer registered', { sessionId: inputs.meta.id, unknown: surface.unknown })
    const ledgerFacts = {
      providerId: inputs.meta.providerId ?? transformed.providerId,
      modelId: inputs.meta.modelId ?? transformed.modelId,
      tools: surface.tools,
    }
    return Object.freeze({ ...transformed, ...ledgerFacts, thinking: transformed.thinking ?? this.options.thinking(inputs.meta.spaceId, ledgerFacts.providerId, ledgerFacts.modelId) })
  }
}
