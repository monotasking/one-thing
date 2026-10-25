import { AnthropicMessagesProvider, type ListedModel, type ModelInfo } from '@onething/backend-next/extension'

export class ClaudeProvider extends AnthropicMessagesProvider {
  readonly id = 'claude'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.anthropic.com', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    const capabilities = raw.capabilities as ClaudeListedCapabilities | null | undefined
    if (listed === null || capabilities === null || capabilities === undefined) return listed
    const efforts = (['low', 'medium', 'high'] as const).filter((level) => capabilities.effort?.[level]?.supported === true)
    const thinks = capabilities.thinking?.supported === true && capabilities.effort?.supported === true && efforts.length > 0
    return {
      ...listed,
      inputs: { image: capabilities.image_input?.supported === true, document: capabilities.pdf_input?.supported === true },
      ...(thinks ? { thinking: { levels: efforts, default: efforts.at(-1) ?? 'high' } } : {}),
    }
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'claude-fable-5-1', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 10, output: 50 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'claude-opus-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'claude-sonnet-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'claude-haiku-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.1, output: 0.5 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
    ]
  }
}

interface ClaudeListedCapabilities {
  readonly image_input?: { readonly supported?: boolean }
  readonly pdf_input?: { readonly supported?: boolean }
  readonly thinking?: { readonly supported?: boolean }
  readonly effort?: { readonly supported?: boolean } & Partial<Record<'low' | 'medium' | 'high', { readonly supported?: boolean } | null>>
}
