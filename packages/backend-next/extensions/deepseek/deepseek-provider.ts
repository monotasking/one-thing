import type { Usage } from '@onething/contract/session-records'
import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { NO_THINKING, OpenAIChatProvider, type ListedModel, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule, type Tokenizer } from '@onething/backend-next/extension'

export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com'

export class DeepSeekProvider extends OpenAIChatProvider {
  readonly id = 'deepseek'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly thinkingRules = DEEPSEEK_THINKING_RULES
  override readonly modelsDevProvider = 'deepseek'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrl: string = DEEPSEEK_BASE_URL, baseUrlOverride: string | null = null) {
    super({ baseUrl, baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'deepseek-chat', contextWindow: 128_000, maxOutputTokens: 8_192, pricePerMillionTokens: { input: 0.27, output: 1.1 }, thinking: NO_THINKING, inputs: { image: false, document: false } },
      { id: 'deepseek-reasoner', contextWindow: 128_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.55, output: 2.19 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: false, document: false } },
    ]
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    const effort = raw.effort as { readonly supported_levels?: unknown; readonly default_level?: unknown } | null | undefined
    if (listed === null || !Array.isArray(effort?.supported_levels)) return listed
    const offered = new Set(effort.supported_levels.flatMap((value) => (typeof value === 'string' && Object.hasOwn(LEVEL_OF_EFFORT, value) ? [LEVEL_OF_EFFORT[value]] : [])))
    const graded = (['low', 'medium', 'high'] as const).filter((level) => offered.has(level))
    if (graded.length === 0) return { ...listed, thinking: { thinks: false } }
    const wanted = typeof effort.default_level === 'string' && Object.hasOwn(LEVEL_OF_EFFORT, effort.default_level) ? LEVEL_OF_EFFORT[effort.default_level] : undefined
    return { ...listed, thinking: { thinks: true, graded, switchable: true, ...(wanted === undefined ? {} : { default: wanted }) } }
  }

  override tokenizer(): Tokenizer {
    return DEEPSEEK_CHAR_RATIO
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    if (level === 'off') return { thinking: { type: 'disabled' } }
    return { thinking: { type: 'enabled' }, reasoning_effort: DEEPSEEK_EFFORT[level] }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'all'
  }

  protected override parseUsage(raw: Record<string, unknown> | null | undefined): Usage {
    const base = super.parseUsage(raw)
    const cacheHit = raw?.prompt_cache_hit_tokens
    const reasoning = (raw?.completion_tokens_details as { reasoning_tokens?: number } | undefined)?.reasoning_tokens
    return {
      ...base,
      ...(typeof cacheHit === 'number' ? { cachedInputTokens: cacheHit } : {}),
      ...(typeof reasoning === 'number' ? { reasoningTokens: reasoning } : {}),
    }
  }
}

const DEEPSEEK_EFFORT: Readonly<Record<Exclude<ThinkingLevel, 'off'>, string>> = { low: 'low', medium: 'high', high: 'max' }

const LEVEL_OF_EFFORT: Readonly<Record<string, Exclude<ThinkingLevel, 'off'>>> = { minimal: 'low', low: 'low', medium: 'medium', high: 'medium', xhigh: 'high', max: 'high', ultra: 'high' }

const SWITCHABLE_WITH_EFFORT: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }

export const DEEPSEEK_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^deepseek-/, thinking: SWITCHABLE_WITH_EFFORT },
]

const HAN = /\p{Script=Han}/u

const DEEPSEEK_CHAR_RATIO: Tokenizer = {
  method: 'deepseek-char-ratio',
  count(text: string): number {
    let han = 0
    let total = 0
    for (const ch of text) {
      total += 1
      if (HAN.test(ch)) han += 1
    }
    return Math.ceil(han * 0.6 + (total - han) * 0.3)
  },
}
