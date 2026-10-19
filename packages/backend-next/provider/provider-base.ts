import type { Usage } from '@onething/contract/session-records'
import { THINKING_LEVELS, type ModelMessage, type ModelThinking, type PartKind, type RequestParams, type ThinkingLevel, type ToolSpec } from '@onething/contract/stages'

export interface ModelInfo {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutputTokens: number
  readonly pricePerMillionTokens: { readonly input: number; readonly output: number }
  readonly thinking: ModelThinking
  readonly inputs: { readonly image: boolean; readonly document: boolean }
}

export const NO_THINKING: ModelThinking = { levels: ['off'], default: 'off' }

export interface ResolvedThinking {
  readonly level: ThinkingLevel
  readonly explicit: boolean
}

export function resolveThinkingLevel(requested: ThinkingLevel | undefined, model: ModelInfo | null): ResolvedThinking | null {
  if (model === null) return requested === undefined ? null : { level: requested, explicit: true }
  const { levels, default: fallback } = model.thinking
  if (requested === undefined || levels.length <= 1) return { level: fallback, explicit: false }
  if (levels.includes(requested)) return { level: requested, explicit: true }
  const wanted = THINKING_LEVELS.indexOf(requested)
  const nearest = [...levels].sort((a, b) => Math.abs(THINKING_LEVELS.indexOf(a) - wanted) - Math.abs(THINKING_LEVELS.indexOf(b) - wanted) || THINKING_LEVELS.indexOf(a) - THINKING_LEVELS.indexOf(b))[0]
  return { level: nearest, explicit: true }
}

export function abortError(): Error {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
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
  partEnd(partIndex: number, content: string, annotations?: Readonly<Record<string, unknown>>): void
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

  protected thinkingBody(_level: ThinkingLevel, _modelId: string): Record<string, unknown> {
    return {}
  }

  protected thinkingFor(request: ProviderStreamRequest): Record<string, unknown> {
    const resolved = resolveThinkingLevel(request.params.thinking, this.model(request.modelId))
    return resolved !== null && resolved.explicit ? this.thinkingBody(resolved.level, request.modelId) : {}
  }
}

export const API_KEY_PLACEHOLDER = 'unset'

export function requireApiKey(providerId: string, apiKey: string): void {
  if (apiKey.length === 0) throw new ProviderHttpError(providerId, 401, '没有配置这家服务商的 API 钥匙')
}

export interface ApiKeySource {
  current(): Promise<string>
  rejected(): void
}

export function clientApiKey(apiKey: string | ApiKeySource): string {
  return typeof apiKey === 'string' && apiKey.length > 0 ? apiKey : API_KEY_PLACEHOLDER
}

export async function apiKeyForRequest(providerId: string, apiKey: string | ApiKeySource): Promise<string> {
  if (typeof apiKey !== 'string') return apiKey.current()
  requireApiKey(providerId, apiKey)
  return apiKey
}

export function noteRejectedApiKey(apiKey: string | ApiKeySource, status: number | undefined): void {
  if (status === 401 && typeof apiKey !== 'string') apiKey.rejected()
}

export class ProviderHttpError extends Error {
  constructor(readonly providerId: string, readonly status: number, body: string) {
    super(`${providerId} 返回 ${status}:${body.slice(0, 500)}`)
    this.name = 'ProviderHttpError'
  }
}
