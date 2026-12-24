import type { Usage } from '@onething/contract/session-records'
import { THINKING_LEVELS, type ModelThinking, type ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, isThinkingEffort, type ListedModel, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule, type Tokenizer } from '@onething/backend-next/extension'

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
      { id: 'deepseek-flash', contextWindow: 1_048_576, maxOutputTokens: 393_216, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.003 }, thinking: SWITCHABLE_WITH_EFFORT, inputs: { image: true, document: false } },
      { id: 'deepseek-v4-pro', contextWindow: 1_048_576, maxOutputTokens: 393_216, pricePerMillionTokens: { input: 0.66, output: 1.98, cacheRead: 0.022 }, thinking: SWITCHABLE_WITH_EFFORT, inputs: { image: false, document: false } },
    ]
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    const effort = raw.effort as { readonly supported_levels?: unknown; readonly default_level?: unknown } | null | undefined
    if (listed === null || !Array.isArray(effort?.supported_levels)) return listed
    const offered: readonly unknown[] = effort.supported_levels
    const graded = THINKING_LEVELS.filter(isThinkingEffort).filter((level) => offered.includes(level))
    if (graded.length === 0) return { ...listed, thinking: { thinks: false } }
    const wanted = graded.find((level) => level === effort.default_level)
    return { ...listed, thinking: { thinks: true, graded, switchable: true, ...(wanted === undefined ? {} : { default: wanted }) } }
  }

  override priceMultiplierAt(_modelId: string, time: number): number {
    return isDeepSeekPeak(time) ? DEEPSEEK_PEAK_MULTIPLIER : 1
  }

  override tokenizer(): Tokenizer {
    return DEEPSEEK_CHAR_RATIO
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    if (level === 'off') return { thinking: { type: 'disabled' } }
    return { thinking: { type: 'enabled' }, ...(level === 'on' ? {} : { reasoning_effort: level }) }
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

const SWITCHABLE_WITH_EFFORT: ModelThinking = { levels: ['off', 'low', 'high', 'max'], default: 'high' }

export const DEEPSEEK_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^deepseek-/, thinking: SWITCHABLE_WITH_EFFORT },
]

const DEEPSEEK_PEAK_MULTIPLIER = 2
const DEEPSEEK_PEAK_HOURS = [{ from: 9, to: 12 }, { from: 14, to: 18 }] as const
const BEIJING_OFFSET_MS = 8 * 60 * 60_000

function isDeepSeekPeak(time: number): boolean {
  const beijing = new Date(time + BEIJING_OFFSET_MS)
  const weekday = beijing.getUTCDay()
  const hour = beijing.getUTCHours()
  return weekday >= 1 && weekday <= 5 && DEEPSEEK_PEAK_HOURS.some(({ from, to }) => hour >= from && hour < to)
}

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
