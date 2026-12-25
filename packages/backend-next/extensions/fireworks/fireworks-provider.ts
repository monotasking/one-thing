import type { ModelThinking } from '@onething/contract/stages'
import { OpenAIChatProvider, type ListedModel, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

const DEEPSEEK_THINKING: ModelThinking = { levels: ['off', 'low', 'high', 'max'], default: 'high' }
const MINIMAX_THINKING: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'max' }
const GLM_THINKING: ModelThinking = { levels: ['low', 'high', 'max'], default: 'max' }
const KIMI_THINKING: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'max'], default: 'max' }
const QWEN_THINKING: ModelThinking = { levels: ['off', 'low', 'high', 'xhigh'], default: 'high' }
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

export const FIREWORKS_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /\/deepseek-v4/, thinking: DEEPSEEK_THINKING },
  { id: /\/minimax-m(3p[1-9]|[4-9])/, thinking: MINIMAX_THINKING },
  { id: /\/glm-5p[3-9]/, thinking: GLM_THINKING },
  { id: /\/kimi-k3p[1-9]/, thinking: KIMI_THINKING },
  { id: /\/qwen4/, thinking: QWEN_THINKING },
]

export const FIREWORKS_NOT_FOR_CHAT: readonly RegExp[] = [/embed/i, /rerank/i, /flux/i, /whisper/i, /stable-diffusion/i, /-asr/i]

const FIREWORKS_MODELS: readonly ModelInfo[] = [
  { id: 'accounts/fireworks/models/kimi-k3p1-pro', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.2 }, thinking: KIMI_THINKING, inputs: IMAGE_INPUT },
  { id: 'accounts/fireworks/models/minimax-m4', contextWindow: 1_048_576, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.8, output: 3.1, cacheRead: 0.05 }, thinking: MINIMAX_THINKING, inputs: IMAGE_INPUT },
  { id: 'accounts/fireworks/models/glm-5p3', contextWindow: 1_048_573, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 1.4, output: 4.4, cacheRead: 0.26 }, thinking: GLM_THINKING, inputs: TEXT_INPUT },
  { id: 'accounts/fireworks/models/qwen4-max', contextWindow: 262_144, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 1.5, output: 4.5, cacheRead: 0.075 }, thinking: QWEN_THINKING, inputs: IMAGE_INPUT },
  { id: 'accounts/fireworks/models/deepseek-v4p1-flash-1214', contextWindow: 1_048_576, maxOutputTokens: 384_000, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.003 }, thinking: DEEPSEEK_THINKING, inputs: IMAGE_INPUT },
]

export class FireworksProvider extends OpenAIChatProvider {
  readonly id = 'fireworks'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = FIREWORKS_NOT_FOR_CHAT
  override readonly thinkingRules = FIREWORKS_THINKING_RULES
  override readonly modelsDevProvider = 'fireworks-ai'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.fireworks.ai/inference/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return FIREWORKS_MODELS
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    if (listed === null || raw.supports_chat === false) return null
    return typeof raw.supports_image_input === 'boolean' ? { ...listed, inputs: { image: raw.supports_image_input, document: false } } : listed
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}
