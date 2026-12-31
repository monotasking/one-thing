import { createHash } from 'node:crypto'
import type { CredentialFault } from '@onething/contract/credentials'
import type { ModelPrice } from '@onething/contract/models'
import type { Usage } from '@onething/contract/session-records'
import { THINKING_LEVELS, type ModelMessage, type ModelThinking, type PartKind, type RequestParams, type ThinkingEffort, type ThinkingLevel, type ToolSpec } from '@onething/contract/stages'

export type ModelFact = 'contextWindow' | 'maxOutputTokens' | 'price'

export interface ModelInfo {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutputTokens: number
  readonly pricePerMillionTokens: ModelPrice
  readonly thinking: ModelThinking
  readonly inputs: { readonly image: boolean; readonly document: boolean }
  readonly tools?: boolean
  readonly imageOutput?: boolean
  readonly maxImages?: number
  readonly estimated?: readonly ModelFact[]
}

export type ListedThinking = { readonly thinks?: boolean; readonly graded?: readonly ThinkingEffort[]; readonly switchable?: boolean; readonly default?: ThinkingLevel }

export interface ListedModel {
  readonly id: string
  readonly contextWindow?: number
  readonly maxOutputTokens?: number
  readonly pricePerMillionTokens?: ModelPrice
  readonly thinking?: ListedThinking
  readonly inputs?: { readonly image: boolean; readonly document: boolean }
  readonly tools?: boolean
  readonly imageOutput?: boolean
  readonly maxImages?: number
}

export interface ProviderEndpoint {
  readonly official: string
  readonly current: string
}

export const NO_THINKING: ModelThinking = { levels: ['off'], default: 'off' }

export interface ThinkingRule {
  readonly id: RegExp
  readonly thinking: ModelThinking
}

export function thinkingByRule(rules: readonly ThinkingRule[], modelId: string): ModelThinking | undefined {
  return rules.find((rule) => rule.id.test(modelId))?.thinking
}

export interface ResolvedThinking {
  readonly level: ThinkingLevel
  readonly explicit: boolean
}

export function resolveThinkingLevel(requested: ThinkingLevel | undefined, model: ModelInfo | null): ResolvedThinking | null {
  if (model === null) return requested === undefined ? null : { level: requested, explicit: true }
  const { levels, default: fallback } = model.thinking
  if (requested === undefined || levels.length <= 1) return { level: fallback, explicit: false }
  if (levels.includes(requested)) return { level: requested, explicit: true }
  return { level: nearestThinkingLevel(levels, requested), explicit: true }
}

export function nearestThinkingLevel(levels: readonly ThinkingLevel[], wanted: ThinkingLevel): ThinkingLevel {
  if (levels.includes(wanted)) return wanted
  const thinking = levels.filter((level) => level !== 'off')
  const candidates = wanted === 'off' || thinking.length === 0 ? levels : thinking
  const distance = (level: ThinkingLevel): number => Math.abs(strengthOf(level) - strengthOf(wanted))
  return [...candidates].sort((a, b) => distance(a) - distance(b) || strengthOf(b) - strengthOf(a))[0] ?? 'off'
}

function strengthOf(level: ThinkingLevel): number {
  return THINKING_LEVELS.indexOf(level === 'on' ? 'high' : level)
}

export function isThinkingEffort(level: ThinkingLevel): level is ThinkingEffort {
  return level !== 'off' && level !== 'on'
}

export type BudgetGrade = 'low' | 'medium' | 'high'

export function budgetGradeOf(level: ThinkingLevel): BudgetGrade {
  if (level === 'minimal' || level === 'low') return 'low'
  return level === 'medium' ? 'medium' : 'high'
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

export interface RequestOrigin {
  readonly sessionId: string | null
  readonly branchId: string | null
  readonly purpose: string
}

export interface ProviderStreamRequest {
  readonly modelId: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly tools: readonly ToolSpec[]
  readonly params: RequestParams
  readonly signal: AbortSignal
  readonly origin?: RequestOrigin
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

export interface ToolRanElsewhere {
  readonly name: string
  readonly args: Readonly<Record<string, unknown>>
  readonly result: string
  readonly ok: boolean
  readonly by: string
}

export interface ProviderSink {
  partStart(partIndex: number, kind: PartKind, tool?: ToolInputPart): void
  chunk(partIndex: number, text: string): void
  partEnd(partIndex: number, content: string, annotations?: Readonly<Record<string, unknown>>): void
  toolRan?(tool: ToolRanElsewhere): void
}

export type ProviderBilling = 'metered' | 'plan' | 'unpriced'
export type ProviderConfiguration = 'configured' | 'optional' | 'missing'

export abstract class Provider {
  abstract readonly id: string
  abstract readonly capabilities: ProviderCapabilities
  abstract catalog(): readonly ModelInfo[]
  abstract streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult>
  readonly notForChat: readonly RegExp[] = []
  readonly thinkingRules: readonly ThinkingRule[] = []
  readonly modelsDevProvider: string | null = null
  readonly billing: ProviderBilling = 'metered'
  readonly modelsInstalledByUser: boolean = false
  private listed: readonly ModelInfo[] | null = null

  priceMultiplierAt(_modelId: string, _time: number): number {
    return 1
  }

  models(): readonly ModelInfo[] {
    return this.listed ?? this.catalog()
  }

  model(modelId: string): ModelInfo | null {
    return this.models().find((m) => m.id === modelId) ?? null
  }

  get endpoint(): ProviderEndpoint | null {
    return null
  }

  open(_signal: AbortSignal): Promise<() => void> {
    return Promise.resolve(() => undefined)
  }

  keyMissing(): boolean {
    return false
  }

  configuration(): ProviderConfiguration {
    return 'configured'
  }

  listingKey(): string {
    return this.endpoint?.current ?? ''
  }

  async listModels(_signal: AbortSignal): Promise<readonly ListedModel[] | null> {
    return null
  }

  adoptModelList(models: readonly ModelInfo[] | null): boolean {
    this.listed = models === null || models.length === 0 ? null : models
    return this.listed !== null
  }

  protected listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    if (typeof raw.id !== 'string' || raw.id.length === 0) return null
    const contextWindow = positiveNumber(raw.context_length) ?? positiveNumber(raw.context_window) ?? positiveNumber(raw.max_model_len) ?? positiveNumber(raw.max_input_tokens)
    const maxOutputTokens = positiveNumber(raw.max_completion_tokens) ?? positiveNumber(raw.max_output_tokens) ?? positiveNumber(raw.max_tokens)
    return { id: raw.id, ...(contextWindow === undefined ? {} : { contextWindow }), ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }) }
  }

  protected listedModelsOf(raws: Iterable<unknown>): ListedModel[] {
    const out: ListedModel[] = []
    for (const raw of raws) {
      const listed = typeof raw === 'object' && raw !== null ? this.listedModelOf(raw as Record<string, unknown>) : null
      if (listed !== null) out.push(listed)
    }
    return out
  }

  tokenizer(_modelId: string): Tokenizer | null {
    return null
  }

  keyFault(error: unknown): CredentialFault | null {
    return error instanceof ProviderHttpError ? httpKeyFault(error) : null
  }

  protected thinkingBody(_level: ThinkingLevel, _modelId: string): Record<string, unknown> {
    return {}
  }

  protected thinkingShownBody(_modelId: string): Record<string, unknown> {
    return {}
  }

  protected thinkingFor(request: ProviderStreamRequest): Record<string, unknown> {
    const resolved = resolveThinkingLevel(request.params.thinking, this.model(request.modelId))
    if (resolved === null || (!resolved.explicit && resolved.level === 'off')) return {}
    return resolved.explicit ? this.thinkingBody(resolved.level, request.modelId) : this.thinkingShownBody(request.modelId)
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

export function endpointOf(official: string, override: string | null | undefined): ProviderEndpoint {
  return { official, current: override ?? official }
}

export function listingKeyOf(endpoint: ProviderEndpoint, apiKey: string | ApiKeySource): string {
  return createHash('sha256').update(`${endpoint.current}\n${typeof apiKey === 'string' ? apiKey : 'signed-in'}`).digest('hex').slice(0, 16)
}

export function listingFailure(providerId: string, err: unknown): Error {
  if (err instanceof ProviderHttpError || (err instanceof Error && err.name === 'AbortError')) return err
  const status = (err as { status?: unknown } | null)?.status
  const message = err instanceof Error ? err.message : String(err)
  return new ProviderHttpError(providerId, typeof status === 'number' ? status : 0, message)
}

export function positiveNumber(value: unknown): number | undefined {
  const number = typeof value === 'string' && value.trim().length > 0 ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : undefined
}

export class ProviderHttpError extends Error {
  constructor(readonly providerId: string, readonly status: number, body: string, readonly code: string | null = null) {
    super(`${providerId} 返回 ${status}:${body.slice(0, 500)}`)
    this.name = 'ProviderHttpError'
  }
}

const QUOTA_MARKERS: readonly RegExp[] = [
  /insufficient[_\s-]?(quota|balance|credits?|funds)/i,
  /exceeded[_\s-]?(your[_\s-]?)?current[_\s-]?quota/i,
  /quota[_\s-]?exceeded/i,
  /credit balance is too low/i,
  /billing[_\s-]?(hard[_\s-]?)?limit/i,
  /usage[_\s-]?limit[_\s-]?(reached|exceeded)/i,
  /\barrearage\b/i,
  /余额不足|额度不足|额度已用完|欠费/,
]

const INVALID_KEY_MARKERS: readonly RegExp[] = [
  /invalid[_\s-]?api[_\s-]?key/i,
  /incorrect api key/i,
  /api[_\s-]?key[_\s-]?(not[_\s-]?valid|invalid|expired|revoked|disabled)/i,
]

export function httpKeyFault(error: ProviderHttpError): CredentialFault | null {
  const { status } = error
  if (status >= 500) return null
  const text = `${error.code ?? ''} ${error.message}`
  if (QUOTA_MARKERS.some((marker) => marker.test(text)) || status === 402) return 'quota'
  if (status === 429) return 'rate-limited'
  if (status === 401 || INVALID_KEY_MARKERS.some((marker) => marker.test(text))) return 'invalid'
  return status === 403 ? 'forbidden' : null
}
