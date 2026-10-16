import type { Usage } from '@onething/contract/session-records'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities, type Tokenizer } from '@onething/backend-next/extension'

export class DeepSeekProvider extends OpenAIChatProvider {
  readonly id = 'deepseek'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }

  constructor(apiKey: string, fetchImpl?: typeof fetch) {
    super({ baseUrl: 'https://api.deepseek.com', apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  models(): readonly ModelInfo[] {
    return [
      { id: 'deepseek-chat', contextWindow: 128_000, maxOutputTokens: 8_192, pricePerMillionTokens: { input: 0.27, output: 1.1 } },
      { id: 'deepseek-reasoner', contextWindow: 128_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.55, output: 2.19 } },
    ]
  }

  override tokenizer(): Tokenizer {
    return DEEPSEEK_CHAR_RATIO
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
