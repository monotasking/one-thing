import { CHARS_PER_TOKEN, countRequestTokens, type TextCounter } from '@onething/contract/token-count'
import type { ModelMessage, RequestAfter, RequestBefore, ToolSpec } from '@onething/contract/stages'
import type { ExtensionApi } from '@onething/backend-next/extension'

export interface ProjectionInput {
  readonly sessionId: string
  readonly spaceId: string
  readonly providerId: string
  readonly modelId: string
  readonly system?: string
  readonly messages: readonly ModelMessage[]
  readonly tools?: readonly ToolSpec[]
}

interface PendingRequest {
  readonly modelKey: string
  readonly rawMessages: number
  readonly rawTotal: number
}

interface LastRequest extends PendingRequest {
  readonly realInputTokens: number
}

/**
 * 一次请求占多少输入:上一次成功的 turn 请求服务商报回的真实输入 + 之后新加内容的估算。
 * 估算用 @onething/contract/token-count 那一份(核心的 request/recipe.budget 也用它),这里不再自己写估算器。
 */
export class ContextProjection {
  private readonly pending = new Map<string, PendingRequest>()
  private readonly last = new Map<string, LastRequest>()

  constructor(private readonly api: ExtensionApi) {}

  before(sessionId: string, spaceId: string, request: RequestBefore): void {
    const counter = this.counterOf(spaceId, request.providerId, request.modelId)
    this.pending.set(sessionId, {
      modelKey: `${request.providerId}/${request.modelId}`,
      rawTotal: countRequestTokens({ system: request.system, messages: request.messages, tools: request.tools, counter }),
      rawMessages: countRequestTokens({ system: '', messages: request.messages, tools: [], counter }),
    })
  }

  after(sessionId: string, request: RequestAfter): void {
    if (request.purpose !== 'turn' || request.error !== null || request.usage.inputTokens <= 0) return
    const pending = this.pending.get(sessionId)
    if (pending !== undefined) this.last.set(sessionId, { ...pending, realInputTokens: request.usage.inputTokens })
  }

  project(input: ProjectionInput): number {
    const counter = this.counterOf(input.spaceId, input.providerId, input.modelId)
    const total = countRequestTokens({ system: input.system ?? '', messages: input.messages, tools: input.tools ?? [], counter })
    const last = this.last.get(input.sessionId)
    if (last === undefined || last.modelKey !== `${input.providerId}/${input.modelId}` || last.rawTotal <= 0) return total
    const ratio = Math.min(5, Math.max(0.2, last.realInputTokens / last.rawTotal))
    const messages = countRequestTokens({ system: '', messages: input.messages, tools: [], counter })
    return Math.max(0, Math.round(last.realInputTokens + (messages - last.rawMessages) * ratio))
  }

  private counterOf(spaceId: string, providerId: string, modelId: string): TextCounter {
    const provider = this.api.providers.inSpace(spaceId).find((one) => one.provider.id === providerId)?.provider
    return provider?.tokenizer(modelId) ?? CHARS_PER_TOKEN
  }
}
