import type { ModelMessage, RequestBefore } from '@onething/contract/stages'
import { messageText } from './history-compact-turns.js'

export function estimateTokens(text: string): number {
  if (text.length === 0) return 0
  const cjk = (text.match(/[一-鿿]/g) ?? []).length
  return Math.ceil(cjk / 1.8 + (text.length - cjk) / 4)
}

export function estimateMessages(messages: readonly ModelMessage[]): number {
  return messages.reduce((n, message) => n + estimateTokens(messageText(message)) + 4, 0)
}

interface LastRequest {
  messagesEstimate: number
  fixedEstimate: number
  realInputTokens: number | null
}

export class Gauge {
  private readonly last = new Map<string, LastRequest>()

  before(sessionId: string, request: RequestBefore): void {
    this.last.set(sessionId, { messagesEstimate: estimateMessages(request.messages), fixedEstimate: estimateTokens(request.system) + estimateTokens(JSON.stringify(request.tools)), realInputTokens: null })
  }

  after(sessionId: string, inputTokens: number): void {
    const last = this.last.get(sessionId)
    if (last !== undefined && inputTokens > 0) last.realInputTokens = inputTokens
  }

  project(sessionId: string, messages: readonly ModelMessage[], fallbackFixed: number): number {
    return this.projectEstimate(sessionId, estimateMessages(messages), fallbackFixed)
  }

  projectEstimate(sessionId: string, messagesEstimate: number, fallbackFixed: number): number {
    const last = this.last.get(sessionId)
    const fixed = last?.fixedEstimate ?? fallbackFixed
    const estimate = messagesEstimate + fixed
    if (last === undefined || last.realInputTokens === null) return estimate
    const ratio = last.realInputTokens / Math.max(1, last.messagesEstimate + last.fixedEstimate)
    return Math.ceil(estimate * ratio)
  }
}
