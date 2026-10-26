import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { AnthropicMessagesProvider, NO_THINKING, type ListedModel, type ModelInfo, type ProviderStreamRequest, type ThinkingRule } from '@onething/backend-next/extension'

export const CLAUDE_BUDGET_FAMILY = /^claude-(3-7-sonnet|(opus|sonnet|haiku)-4(-[015])?(-\d{8})?$)/
export const CLAUDE_OFF_BETWEEN_TOOLS = /^claude-sonnet-5-5/
export const CLAUDE_THINKING_BUDGETS: Readonly<Record<Exclude<ThinkingLevel, 'off'>, number>> = { low: 4_096, medium: 8_192, high: 16_384 }
const BUDGET_HEADROOM = 4_096

const ALWAYS_THINKS: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'high' }
const ALWAYS_THINKS_DEFAULT_MEDIUM: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'medium' }
const SWITCHABLE_DEFAULT_HIGH: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'high' }
const SWITCHABLE_DEFAULT_MEDIUM: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }
const SWITCHABLE_DEFAULT_OFF: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'off' }

export const CLAUDE_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^claude-(fable|mythos)-/, thinking: ALWAYS_THINKS },
  { id: /^claude-opus-5-5/, thinking: ALWAYS_THINKS_DEFAULT_MEDIUM },
  { id: /^claude-sonnet-5-5/, thinking: SWITCHABLE_DEFAULT_HIGH },
  { id: /^claude-haiku-5-5/, thinking: SWITCHABLE_DEFAULT_MEDIUM },
  { id: /^claude-(opus|sonnet)-5(-\d{8})?$/, thinking: SWITCHABLE_DEFAULT_HIGH },
  { id: /^claude-(opus|sonnet)-4-[6-9]/, thinking: SWITCHABLE_DEFAULT_OFF },
  { id: CLAUDE_BUDGET_FAMILY, thinking: SWITCHABLE_DEFAULT_OFF },
  { id: /^claude-3-/, thinking: NO_THINKING },
  { id: /^claude-/, thinking: ALWAYS_THINKS },
]

export class ClaudeProvider extends AnthropicMessagesProvider {
  readonly id = 'claude'
  override readonly thinkingRules = CLAUDE_THINKING_RULES
  override readonly modelsDevProvider = 'anthropic'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.anthropic.com', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    const capabilities = raw.capabilities as ClaudeListedCapabilities | null | undefined
    if (listed === null || capabilities === null || capabilities === undefined) return listed
    const efforts = (['low', 'medium', 'high'] as const).filter((level) => capabilities.effort?.[level]?.supported === true)
    const thinks = capabilities.thinking?.supported
    return {
      ...listed,
      inputs: { image: capabilities.image_input?.supported === true, document: capabilities.pdf_input?.supported === true },
      ...(typeof thinks === 'boolean' ? { thinking: thinks ? { thinks, ...(efforts.length > 0 ? { graded: efforts } : {}) } : { thinks } } : {}),
    }
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (level === 'off') return CLAUDE_OFF_BETWEEN_TOOLS.test(modelId) ? { thinking: { type: 'between_tools' } } : super.thinkingBody(level, modelId)
    if (CLAUDE_BUDGET_FAMILY.test(modelId)) return { thinking: { type: 'enabled', budget_tokens: CLAUDE_THINKING_BUDGETS[level] } }
    return super.thinkingBody(level, modelId)
  }

  protected override requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const body = super.requestBody(request)
    const thinking = body.thinking as { readonly type?: unknown; readonly budget_tokens?: unknown } | undefined
    if (thinking?.type === 'enabled' && typeof thinking.budget_tokens === 'number' && typeof body.max_tokens === 'number' && body.max_tokens <= thinking.budget_tokens) {
      body.max_tokens = thinking.budget_tokens + BUDGET_HEADROOM
    }
    return body
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'claude-fable-5-1', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 10, output: 50 }, thinking: ALWAYS_THINKS, inputs: { image: true, document: true } },
      { id: 'claude-opus-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20 }, thinking: ALWAYS_THINKS_DEFAULT_MEDIUM, inputs: { image: true, document: true } },
      { id: 'claude-sonnet-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10 }, thinking: SWITCHABLE_DEFAULT_HIGH, inputs: { image: true, document: true } },
      { id: 'claude-haiku-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.1, output: 0.5 }, thinking: SWITCHABLE_DEFAULT_MEDIUM, inputs: { image: true, document: true } },
    ]
  }
}

interface ClaudeListedCapabilities {
  readonly image_input?: { readonly supported?: boolean }
  readonly pdf_input?: { readonly supported?: boolean }
  readonly thinking?: { readonly supported?: boolean }
  readonly effort?: { readonly supported?: boolean } & Partial<Record<'low' | 'medium' | 'high', { readonly supported?: boolean } | null>>
}
