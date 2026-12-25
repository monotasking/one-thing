import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, type ListedModel, type ModelInfo, type ProviderCapabilities, type ProviderStreamRequest } from '@onething/backend-next/extension'

const TO_MAX: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' }
const TO_HIGH: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'high' }
const LOW_HIGH_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'high' }
const IMAGE_AND_PDF = { image: true, document: true } as const

const VERCEL_MODELS: readonly ModelInfo[] = [
  { id: 'anthropic/claude-opus-5.6', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }, thinking: TO_MAX, inputs: IMAGE_AND_PDF },
  { id: 'anthropic/claude-sonnet-5.6', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, thinking: TO_MAX, inputs: IMAGE_AND_PDF },
  { id: 'openai/gpt-6.3-astra', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 8, output: 40, cacheRead: 0.4 }, thinking: TO_MAX, inputs: IMAGE_AND_PDF },
  { id: 'google/gemini-4-argon', contextWindow: 1_000_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 4, output: 20, cacheRead: 0.2 }, thinking: TO_HIGH, inputs: IMAGE_AND_PDF },
  { id: 'moonshotai/kimi-k3.1-pro', contextWindow: 1_000_000, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.2 }, thinking: LOW_HIGH_MAX, inputs: { image: true, document: false } },
]

export class VercelProvider extends OpenAIChatProvider {
  readonly id = 'vercel'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly modelsDevProvider = 'vercel'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://ai-gateway.vercel.sh/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return VERCEL_MODELS
  }

  protected override requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    return { providerOptions: { gateway: { caching: 'auto' } }, ...super.requestBody(request) }
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    if (listed === null || raw.type !== 'language') return null
    const inputs = (raw.modalities as { readonly input?: readonly string[] } | undefined)?.input
    return inputs === undefined ? listed : { ...listed, inputs: { image: inputs.includes('image'), document: inputs.includes('pdf') } }
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    return { reasoning: level === 'off' ? { enabled: false } : level === 'on' ? { enabled: true } : { effort: level } }
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.reasoning === 'string' ? delta.reasoning : null
  }
}
