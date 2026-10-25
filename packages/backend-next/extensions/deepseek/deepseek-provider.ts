import type { Usage } from '@onething/contract/session-records'
import type { ThinkingLevel } from '@onething/contract/stages'
import { NO_THINKING, OpenAIChatProvider, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type Tokenizer } from '@onething/backend-next/extension'

export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com'

export class DeepSeekProvider extends OpenAIChatProvider {
  readonly id = 'deepseek'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrl: string = DEEPSEEK_BASE_URL, baseUrlOverride: string | null = null) {
    super({ baseUrl, baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'deepseek-chat', contextWindow: 128_000, maxOutputTokens: 8_192, pricePerMillionTokens: { input: 0.27, output: 1.1 }, thinking: NO_THINKING, inputs: { image: false, document: false } },
      { id: 'deepseek-reasoner', contextWindow: 128_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.55, output: 2.19 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: false, document: false } },
    ]
  }

  override tokenizer(): Tokenizer {
    return DEEPSEEK_CHAR_RATIO
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    return { reasoning: { effort: DEEPSEEK_EFFORT[level] } }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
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

const DEEPSEEK_EFFORT: Readonly<Record<ThinkingLevel, string>> = { off: 'none', low: 'low', medium: 'high', high: 'max' }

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
