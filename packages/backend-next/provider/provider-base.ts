import type { Usage } from '@onething/contract/session-records'
import type { ModelMessage, PartKind, RequestParams, ToolSpec } from '@onething/contract/stages'

export interface ModelInfo {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutputTokens: number
  readonly pricePerMillionTokens: { readonly input: number; readonly output: number }
}

export interface ProviderCapabilities {
  readonly tools: boolean
  readonly reasoning: boolean
  readonly imageOutput: boolean
}

export interface ProviderStreamRequest {
  readonly modelId: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly tools: readonly ToolSpec[]
  readonly params: RequestParams
  readonly signal: AbortSignal
}

export interface ProviderToolCall {
  readonly id: string
  readonly name: string
  readonly args: unknown
}

export interface ProviderStreamResult {
  readonly finish: 'stop' | 'tool_calls' | 'length' | 'error'
  readonly usage: Usage
  readonly toolCalls: readonly ProviderToolCall[]
}

export interface ToolInputPart {
  readonly id: string
  readonly name: string
}

export interface Tokenizer {
  readonly method: string
  count(text: string): number
}

export interface ProviderSink {
  partStart(partIndex: number, kind: PartKind, tool?: ToolInputPart): void
  chunk(partIndex: number, text: string): void
  partEnd(partIndex: number, content: string): void
}

export abstract class Provider {
  abstract readonly id: string
  abstract readonly capabilities: ProviderCapabilities
  abstract models(): readonly ModelInfo[]
  abstract streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult>

  model(modelId: string): ModelInfo | null {
    return this.models().find((m) => m.id === modelId) ?? null
  }

  tokenizer(_modelId: string): Tokenizer | null {
    return null
  }
}

export class ProviderHttpError extends Error {
  constructor(readonly providerId: string, readonly status: number, body: string) {
    super(`${providerId} 返回 ${status}:${body.slice(0, 500)}`)
    this.name = 'ProviderHttpError'
  }
}
