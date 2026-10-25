import type { ModelThinking } from '@onething/contract/stages'
import { NO_THINKING, OpenAIChatProvider, type ModelInfo, type ProviderCapabilities } from '@onething/backend-next/extension'

export class GrokVendor extends OpenAIChatProvider {
  readonly id = 'grok'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }

  override readonly notForChat = GROK_NOT_FOR_CHAT

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.x.ai/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return GROK_MODELS
  }
}

export const GROK_NOT_FOR_CHAT: readonly RegExp[] = [/image/i, /imagine/i, /video/i, /embed/i]

const ALWAYS_THINKS_EFFORT: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'high' }
const EFFORT_OR_NONE: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'low' }
const READS_IMAGES = { image: true, document: false } as const

const GROK_MODELS: readonly ModelInfo[] = [
  { id: 'grok-4.7', contextWindow: 500_000, maxOutputTokens: 500_000, pricePerMillionTokens: { input: 2, output: 6 }, thinking: ALWAYS_THINKS_EFFORT, inputs: READS_IMAGES },
  { id: 'grok-4.6', contextWindow: 500_000, maxOutputTokens: 500_000, pricePerMillionTokens: { input: 2, output: 6 }, thinking: ALWAYS_THINKS_EFFORT, inputs: READS_IMAGES },
  { id: 'grok-4.5', contextWindow: 500_000, maxOutputTokens: 500_000, pricePerMillionTokens: { input: 2, output: 6 }, thinking: ALWAYS_THINKS_EFFORT, inputs: READS_IMAGES },
  { id: 'grok-4.3', contextWindow: 1_000_000, maxOutputTokens: 30_000, pricePerMillionTokens: { input: 1.25, output: 2.5 }, thinking: EFFORT_OR_NONE, inputs: READS_IMAGES },
  { id: 'grok-4.20-0309-reasoning', contextWindow: 1_000_000, maxOutputTokens: 30_000, pricePerMillionTokens: { input: 1.25, output: 2.5 }, thinking: NO_THINKING, inputs: READS_IMAGES },
  { id: 'grok-4.20-0309-non-reasoning', contextWindow: 1_000_000, maxOutputTokens: 30_000, pricePerMillionTokens: { input: 1.25, output: 2.5 }, thinking: NO_THINKING, inputs: READS_IMAGES },
  { id: 'grok-build-0.1', contextWindow: 256_000, maxOutputTokens: 256_000, pricePerMillionTokens: { input: 1, output: 2 }, thinking: NO_THINKING, inputs: READS_IMAGES },
]
