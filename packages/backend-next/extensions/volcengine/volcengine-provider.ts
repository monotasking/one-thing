import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, type ListedModel, type ModelInfo, type Provider, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

export type VolcengineEndpoint = 'general' | 'coding'

export const VOLCENGINE_BASE_URLS: Readonly<Record<VolcengineEndpoint, string>> = {
  general: 'https://ark.cn-beijing.volces.com/api/v3',
  coding: 'https://ark.cn-beijing.volces.com/api/coding/v3',
}

export const VOLCENGINE_MODELS_DEV: Readonly<Record<VolcengineEndpoint, string>> = { general: 'volcengine', coding: 'volcengine-coding-plan' }

const TO_MAX_DEFAULT_HIGH: ModelThinking = { levels: ['off', 'low', 'high', 'max'], default: 'high' }
const TO_HIGH_DEFAULT_HIGH: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'high' }
const TO_HIGH_DEFAULT_MEDIUM: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }
const HIGH_OR_MAX: ModelThinking = { levels: ['off', 'high', 'max'], default: 'max' }
const ALWAYS_TO_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'max' }
const IMAGE_AND_PDF_INPUT = { image: true, document: true } as const
const IMAGE_INPUT = { image: true, document: false } as const

export const VOLCENGINE_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^(doubao-seed-evolving|(doubao-seed|coze)-2[-.]2|deepseek-v4)/, thinking: TO_MAX_DEFAULT_HIGH },
  { id: /^doubao-seed-2[-.]1/, thinking: TO_HIGH_DEFAULT_HIGH },
  { id: /^doubao-seed-(2[-.]0|character)/, thinking: TO_HIGH_DEFAULT_MEDIUM },
  { id: /^glm-5[-.]2/, thinking: HIGH_OR_MAX },
  { id: /^(glm-5[-.][3-9]|kimi-k3)/, thinking: ALWAYS_TO_MAX },
]

export const VOLCENGINE_NOT_FOR_CHAT: readonly RegExp[] = [/embedding/i, /seedream/i, /seededit/i, /seedance/i, /seed3d/i, /seed-world/i, /3d/i, /-tts/i, /-asr/i, /audio/i, /translation/i, /^wan/i, /rerank/i]

const VOLCENGINE_GENERAL_MODELS: readonly ModelInfo[] = [
  { id: 'doubao-seed-2-2-turbo-261215', contextWindow: 1_048_576, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.44765, output: 2.23823, cacheRead: 0.02238 }, thinking: TO_MAX_DEFAULT_HIGH, inputs: IMAGE_AND_PDF_INPUT },
  { id: 'doubao-seed-2-1-pro-260915', contextWindow: 1_048_576, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.8983, output: 4.49149, cacheRead: 0.17966 }, thinking: TO_HIGH_DEFAULT_HIGH, inputs: IMAGE_AND_PDF_INPUT },
  { id: 'doubao-seed-2-1-lite-260915', contextWindow: 1_048_576, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.11977, output: 0.40423, cacheRead: 0.02395 }, thinking: TO_HIGH_DEFAULT_HIGH, inputs: IMAGE_AND_PDF_INPUT },
  { id: 'deepseek-v4-1-flash-261214', contextWindow: 1_048_576, maxOutputTokens: 393_216, pricePerMillionTokens: { input: 0.14922, output: 0.59686, cacheRead: 0.00298 }, thinking: TO_MAX_DEFAULT_HIGH, inputs: IMAGE_AND_PDF_INPUT },
  { id: 'glm-5-4-261123', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.19808, output: 4.19328, cacheRead: 0.29952 }, thinking: ALWAYS_TO_MAX, inputs: IMAGE_AND_PDF_INPUT },
  { id: 'kimi-k3-1-pro-261024', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 1.94631, output: 10.18071, cacheRead: 0.19463 }, thinking: ALWAYS_TO_MAX, inputs: IMAGE_AND_PDF_INPUT },
]

const VOLCENGINE_CODING_MODELS: readonly ModelInfo[] = [
  { id: 'doubao-seed-2.2-turbo', contextWindow: 1_048_576, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0, output: 0 }, thinking: TO_MAX_DEFAULT_HIGH, inputs: IMAGE_INPUT },
  { id: 'doubao-seed-2.1-pro', contextWindow: 1_048_576, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0, output: 0 }, thinking: TO_HIGH_DEFAULT_HIGH, inputs: IMAGE_INPUT },
  { id: 'deepseek-v4.1-flash', contextWindow: 1_048_576, maxOutputTokens: 393_216, pricePerMillionTokens: { input: 0, output: 0 }, thinking: TO_MAX_DEFAULT_HIGH, inputs: IMAGE_INPUT },
  { id: 'glm-5.4', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ALWAYS_TO_MAX, inputs: IMAGE_INPUT },
  { id: 'kimi-k3.1-pro', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ALWAYS_TO_MAX, inputs: IMAGE_INPUT },
]

const VOLCENGINE_MODELS: Readonly<Record<VolcengineEndpoint, readonly ModelInfo[]>> = { general: VOLCENGINE_GENERAL_MODELS, coding: VOLCENGINE_CODING_MODELS }

export class VolcengineProvider extends OpenAIChatProvider {
  readonly id = 'volcengine'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = VOLCENGINE_NOT_FOR_CHAT
  override readonly thinkingRules = VOLCENGINE_THINKING_RULES
  override readonly modelsDevProvider: string
  override readonly billing: Provider['billing']

  constructor(apiKey: string, readonly tier: VolcengineEndpoint, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: VOLCENGINE_BASE_URLS[tier], baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.modelsDevProvider = VOLCENGINE_MODELS_DEV[tier]
    this.billing = tier === 'coding' ? 'plan' : 'metered'
  }

  catalog(): readonly ModelInfo[] {
    return VOLCENGINE_MODELS[this.tier]
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    return raw.status === 'Shutdown' ? null : super.listedModelOf(raw)
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    if (level === 'off') return { thinking: { type: 'disabled' } }
    return level === 'on' ? { thinking: { type: 'enabled' } } : { reasoning_effort: level }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'all'
  }
}
