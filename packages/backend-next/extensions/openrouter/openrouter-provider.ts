import type { ThinkingLevel } from '@onething/contract/stages'
import { NO_THINKING, OpenAIChatProvider, type ModelInfo, type ProviderCapabilities } from '@onething/backend-next/extension'

export const OPENROUTER_ATTRIBUTION_HEADERS: Readonly<Record<string, string>> = { 'HTTP-Referer': 'https://onething.app', 'X-Title': 'onething' }

export class OpenRouterVendor extends OpenAIChatProvider {
  readonly id = 'openrouter'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }

  constructor(apiKey: string, fetchImpl?: typeof fetch) {
    super({ baseUrl: 'https://openrouter.ai/api/v1', apiKey, defaultHeaders: OPENROUTER_ATTRIBUTION_HEADERS, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  models(): readonly ModelInfo[] {
    return [
      { id: 'openai/gpt-5.5', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 5, output: 30 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'openai/gpt-4o', contextWindow: 128_000, maxOutputTokens: 16_384, pricePerMillionTokens: { input: 2.5, output: 10 }, thinking: NO_THINKING, inputs: { image: true, document: true } },
      { id: 'anthropic/claude-opus-5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'anthropic/claude-sonnet-5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'x-ai/grok-4.7', contextWindow: 500_000, maxOutputTokens: 450_000, pricePerMillionTokens: { input: 2, output: 6 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
    ]
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    return { reasoning: level === 'off' ? { enabled: false } : { effort: level } }
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.reasoning === 'string' ? delta.reasoning : null
  }
}
