import type { ModelMessage, ModelThinking } from '@onething/contract/stages'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

const GRADED: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'medium' }
const SWITCHABLE_TO_HIGH: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'high' }
const EVERY_LEVEL: ModelThinking = { levels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' }
const ALWAYS_TO_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'max' }
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

export const CEREBRAS_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^gpt-oss/, thinking: GRADED },
  { id: /^qwen-3/, thinking: SWITCHABLE_TO_HIGH },
  { id: /^inkling/, thinking: EVERY_LEVEL },
  { id: /^(kimi-k3|glm-5)/, thinking: ALWAYS_TO_MAX },
]

export const CEREBRAS_NOT_FOR_CHAT: readonly RegExp[] = [/embed/i]

const CEREBRAS_MODELS: readonly ModelInfo[] = [
  { id: 'qwen-3.8-27b', contextWindow: 131_072, maxOutputTokens: 40_960, pricePerMillionTokens: { input: 0.99, output: 1.49, cacheRead: 0.99 }, thinking: SWITCHABLE_TO_HIGH, inputs: IMAGE_INPUT },
  { id: 'inkling-2-small', contextWindow: 262_144, maxOutputTokens: 40_960, pricePerMillionTokens: { input: 0.19, output: 1.5, cacheRead: 0.19 }, thinking: EVERY_LEVEL, inputs: IMAGE_INPUT },
  { id: 'gpt-oss-120b', contextWindow: 131_072, maxOutputTokens: 40_960, pricePerMillionTokens: { input: 0.35, output: 0.75, cacheRead: 0.35 }, thinking: GRADED, inputs: TEXT_INPUT },
]

export class CerebrasProvider extends OpenAIChatProvider {
  readonly id = 'cerebras'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = CEREBRAS_NOT_FOR_CHAT
  override readonly thinkingRules = CEREBRAS_THINKING_RULES
  override readonly modelsDevProvider = 'cerebras'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.cerebras.ai/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return CEREBRAS_MODELS
  }

  protected override encodeMessage(message: ModelMessage, options?: { readonly reasoning: boolean }): unknown[] {
    return super.encodeMessage(message, options).map((encoded) => {
      const { reasoning_content: reasoning, ...rest } = encoded as Record<string, unknown>
      return reasoning === undefined ? rest : { ...rest, reasoning }
    })
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.reasoning === 'string' ? delta.reasoning : null
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'all'
  }
}
