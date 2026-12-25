import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

const SWITCHABLE: ModelThinking = { levels: ['off', 'on'], default: 'on' }
const IMAGE_INPUT = { image: true, document: false } as const

export const MIMO_THINKING_RULES: readonly ThinkingRule[] = [{ id: /^mimo-v/, thinking: SWITCHABLE }]

export const MIMO_NOT_FOR_CHAT: readonly RegExp[] = [/-tts/i, /-asr/i]

const MIMO_MODELS: readonly ModelInfo[] = [
  { id: 'mimo-v2.6-pro', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.435, output: 0.87, cacheRead: 0.0036 }, thinking: SWITCHABLE, inputs: IMAGE_INPUT },
  { id: 'mimo-v2.6-flash', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.14, output: 0.28, cacheRead: 0.0028 }, thinking: SWITCHABLE, inputs: IMAGE_INPUT },
  { id: 'mimo-v2.6-pro-ultraspeed', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 4.35, output: 8.7, cacheRead: 0.036 }, thinking: SWITCHABLE, inputs: IMAGE_INPUT },
]

export class MimoProvider extends OpenAIChatProvider {
  readonly id = 'mimo'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = MIMO_NOT_FOR_CHAT
  override readonly thinkingRules = MIMO_THINKING_RULES
  override readonly modelsDevProvider = 'xiaomi'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.xiaomimimo.com/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return MIMO_MODELS
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    return { thinking: { type: level === 'off' ? 'disabled' : 'enabled' } }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'all'
  }
}
