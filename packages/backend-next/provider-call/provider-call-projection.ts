import { CHARS_PER_TOKEN, countRequestTokens, type TextCounter } from '@onething/contract/token-count'
import type { ModelMessage, ToolSpec } from '@onething/contract/stages'
import type { ProviderRegistry } from './provider-call-registry.js'

export interface ProjectionInput {
  readonly sessionId: string
  readonly spaceId: string
  readonly providerId: string
  readonly modelId: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly tools?: readonly ToolSpec[]
}

interface CountedRequest {
  readonly modelKey: string
  readonly rawMessages: number
  readonly rawTotal: number
}

interface AnsweredRequest extends CountedRequest {
  readonly realInputTokens: number
}

export class ContextProjection {
  private readonly last = new Map<string, AnsweredRequest>()

  constructor(private readonly providers: ProviderRegistry) {}

  project(input: ProjectionInput): number {
    const { modelKey, rawMessages, rawTotal } = this.counted(input)
    const last = this.last.get(input.sessionId)
    if (last === undefined || last.modelKey !== modelKey || last.rawTotal <= 0) return rawTotal
    const ratio = Math.min(5, Math.max(0.2, last.realInputTokens / last.rawTotal))
    return Math.max(0, Math.round(last.realInputTokens + (rawMessages - last.rawMessages) * ratio))
  }

  answered(input: ProjectionInput, realInputTokens: number): void {
    if (realInputTokens > 0) this.last.set(input.sessionId, { ...this.counted(input), realInputTokens })
  }

  private counted({ spaceId, providerId, modelId, system, messages, tools = [] }: ProjectionInput): CountedRequest {
    const counter: TextCounter = this.providers.lookup(spaceId, providerId)?.tokenizer(modelId) ?? CHARS_PER_TOKEN
    return {
      modelKey: `${providerId}/${modelId}`,
      rawTotal: countRequestTokens({ system, messages, tools, counter }),
      rawMessages: countRequestTokens({ system: '', messages, tools: [], counter }),
    }
  }
}
