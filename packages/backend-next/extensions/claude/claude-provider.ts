import { AnthropicMessagesProvider, type ModelInfo } from '@onething/backend-next/extension'

export class ClaudeProvider extends AnthropicMessagesProvider {
  readonly id = 'claude'

  constructor(apiKey: string, fetchImpl?: typeof fetch) {
    super({ baseUrl: 'https://api.anthropic.com', apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  models(): readonly ModelInfo[] {
    return [
      { id: 'claude-fable-5-1', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 10, output: 50 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'claude-opus-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'claude-sonnet-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'claude-haiku-5-5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.1, output: 0.5 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
    ]
  }
}
