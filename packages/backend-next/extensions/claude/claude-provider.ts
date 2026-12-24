import { THINKING_LEVELS, type ModelThinking, type ThinkingEffort, type ThinkingLevel } from '@onething/contract/stages'
import { AnthropicMessagesProvider, NO_THINKING, budgetGradeOf, isThinkingEffort, type BudgetGrade, type ListedModel, type ModelInfo, type ProviderStreamRequest, type ThinkingRule } from '@onething/backend-next/extension'

export const CLAUDE_BUDGET_FAMILY = /^claude-(3-7-sonnet|(opus|sonnet|haiku)-4(-[015])?(-\d{8})?$)/
export const CLAUDE_OFF_BETWEEN_TOOLS = /^claude-sonnet-5-5/
export const CLAUDE_THINKING_BUDGETS: Readonly<Record<BudgetGrade, number>> = { low: 4_096, medium: 8_192, high: 16_384 }
const BUDGET_HEADROOM = 4_096

const EPHEMERAL_CACHE = { type: 'ephemeral' } as const

const EVERY_EFFORT: readonly ThinkingEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']
const ALWAYS_THINKS: ModelThinking = { levels: EVERY_EFFORT, default: 'high' }
const ALWAYS_THINKS_DEFAULT_MEDIUM: ModelThinking = { levels: EVERY_EFFORT, default: 'medium' }
const SWITCHABLE_DEFAULT_HIGH: ModelThinking = { levels: ['off', ...EVERY_EFFORT], default: 'high' }
const SWITCHABLE_DEFAULT_MEDIUM: ModelThinking = { levels: ['off', ...EVERY_EFFORT], default: 'medium' }
const SWITCHABLE_DEFAULT_OFF: ModelThinking = { levels: ['off', ...EVERY_EFFORT], default: 'off' }
const WITHOUT_XHIGH_DEFAULT_OFF: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'max'], default: 'off' }
const BUDGETED_DEFAULT_OFF: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'off' }

export const CLAUDE_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^claude-(fable|mythos)-/, thinking: ALWAYS_THINKS },
  { id: /^claude-(opus-5-[56]|sonnet-5-6)/, thinking: ALWAYS_THINKS_DEFAULT_MEDIUM },
  { id: /^claude-sonnet-5-5/, thinking: SWITCHABLE_DEFAULT_HIGH },
  { id: /^claude-haiku-5-5/, thinking: SWITCHABLE_DEFAULT_MEDIUM },
  { id: /^claude-(opus|sonnet)-5(-\d{8})?$/, thinking: SWITCHABLE_DEFAULT_HIGH },
  { id: /^claude-(opus|sonnet)-4-6/, thinking: WITHOUT_XHIGH_DEFAULT_OFF },
  { id: /^claude-(opus|sonnet)-4-[7-9]/, thinking: SWITCHABLE_DEFAULT_OFF },
  { id: CLAUDE_BUDGET_FAMILY, thinking: BUDGETED_DEFAULT_OFF },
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
    const efforts = THINKING_LEVELS.filter(isThinkingEffort).filter((level) => capabilities.effort?.[level]?.supported === true)
    const thinks = capabilities.thinking?.supported
    return {
      ...listed,
      inputs: { image: capabilities.image_input?.supported === true, document: capabilities.pdf_input?.supported === true },
      ...(typeof thinks === 'boolean' ? { thinking: thinks ? { thinks, ...(efforts.length > 0 ? { graded: efforts } : {}) } : { thinks } } : {}),
    }
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (level === 'off') return CLAUDE_OFF_BETWEEN_TOOLS.test(modelId) ? { thinking: { type: 'between_tools' } } : super.thinkingBody(level, modelId)
    if (CLAUDE_BUDGET_FAMILY.test(modelId)) return { thinking: { type: 'enabled', budget_tokens: CLAUDE_THINKING_BUDGETS[budgetGradeOf(level)] } }
    return super.thinkingBody(level, modelId)
  }

  protected override requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const body = super.requestBody(request)
    const thinking = body.thinking as { readonly type?: unknown; readonly budget_tokens?: unknown } | undefined
    if (thinking?.type === 'enabled' && typeof thinking.budget_tokens === 'number' && typeof body.max_tokens === 'number' && body.max_tokens <= thinking.budget_tokens) {
      body.max_tokens = thinking.budget_tokens + BUDGET_HEADROOM
    }
    return continues(request) ? { ...body, ...cachedPromptOf(request.system) } : body
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'claude-fable-5-1', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 }, thinking: ALWAYS_THINKS, inputs: { image: true, document: true } },
      { id: 'claude-opus-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }, thinking: ALWAYS_THINKS_DEFAULT_MEDIUM, inputs: { image: true, document: true } },
      { id: 'claude-sonnet-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, thinking: SWITCHABLE_DEFAULT_HIGH, inputs: { image: true, document: true } },
      { id: 'claude-haiku-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, longContext: [{ aboveInputTokens: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }] }, thinking: SWITCHABLE_DEFAULT_MEDIUM, inputs: { image: true, document: true } },
    ]
  }
}

function continues(request: ProviderStreamRequest): boolean {
  return request.tools.length > 0 || request.messages.some((message) => message.role === 'assistant')
}

function cachedPromptOf(system: string): Record<string, unknown> {
  return {
    cache_control: EPHEMERAL_CACHE,
    ...(system.length === 0 ? {} : { system: [{ type: 'text', text: system, cache_control: EPHEMERAL_CACHE }] }),
  }
}

interface ClaudeListedCapabilities {
  readonly image_input?: { readonly supported?: boolean }
  readonly pdf_input?: { readonly supported?: boolean }
  readonly thinking?: { readonly supported?: boolean }
  readonly effort?: { readonly supported?: boolean } & Partial<Record<ThinkingEffort, { readonly supported?: boolean } | null>>
}
