import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, isThinkingEffort, type ModelInfo, type Provider, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

export type ZhipuEndpoint = 'general' | 'coding'

export const ZHIPU_BASE_URLS: Readonly<Record<ZhipuEndpoint, string>> = {
  general: 'https://open.bigmodel.cn/api/paas/v4',
  coding: 'https://open.bigmodel.cn/api/coding/paas/v4',
}

const SWITCHABLE_THINKING: ModelThinking = { levels: ['off', 'on'], default: 'on' }
const ALWAYS_THINKING: ModelThinking = { levels: ['on'], default: 'on' }
const GRADED_ALWAYS_THINKING: ModelThinking = { levels: ['low', 'high', 'max'], default: 'max' }
const SWITCHABLE_HIGH_OR_MAX: ModelThinking = { levels: ['off', 'high', 'max'], default: 'max' }
const TEXT_INPUT = { image: false, document: false } as const

export const ZHIPU_MODELS_DEV: Readonly<Record<ZhipuEndpoint, string>> = { general: 'zhipuai', coding: 'zhipuai-coding-plan' }

export const ZHIPU_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^glm-(5\.([3-9]|\d{2,})|[6-9])/, thinking: GRADED_ALWAYS_THINKING },
  { id: /^glm-5\.2/, thinking: SWITCHABLE_HIGH_OR_MAX },
  { id: /^glm-z1/, thinking: ALWAYS_THINKING },
  { id: /^glm-(4\.([5-9]|\d{2,})|5)/, thinking: SWITCHABLE_THINKING },
]

const ZHIPU_GENERAL_MODELS: readonly ModelInfo[] = [
  { id: 'glm-5.3', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.4, output: 4.4, cacheRead: 0.26 }, thinking: GRADED_ALWAYS_THINKING, inputs: TEXT_INPUT },
  { id: 'glm-5.3-flash', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.15, output: 0.5, cacheRead: 0.03 }, thinking: GRADED_ALWAYS_THINKING, inputs: TEXT_INPUT },
  { id: 'glm-5.2', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.4, output: 4.4, cacheRead: 0.26 }, thinking: SWITCHABLE_HIGH_OR_MAX, inputs: TEXT_INPUT },
  { id: 'glm-5.1', contextWindow: 200_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.4, output: 4.4, cacheRead: 0.26 }, thinking: SWITCHABLE_THINKING, inputs: TEXT_INPUT },
  { id: 'glm-5', contextWindow: 204_800, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1, output: 3.2, cacheRead: 0.2 }, thinking: SWITCHABLE_THINKING, inputs: TEXT_INPUT },
  { id: 'glm-4.7', contextWindow: 204_800, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.6, output: 2.2, cacheRead: 0.11 }, thinking: SWITCHABLE_THINKING, inputs: TEXT_INPUT },
  { id: 'glm-4.7-flash', contextWindow: 200_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0, output: 0 }, thinking: SWITCHABLE_THINKING, inputs: TEXT_INPUT },
  { id: 'glm-4.6', contextWindow: 204_800, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.6, output: 2.2, cacheRead: 0.11 }, thinking: SWITCHABLE_THINKING, inputs: TEXT_INPUT },
]

const ZHIPU_CODING_MODELS: readonly ModelInfo[] = [
  { id: 'glm-5.3', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0, output: 0 }, thinking: GRADED_ALWAYS_THINKING, inputs: TEXT_INPUT },
  { id: 'glm-5.3-highspeed', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0, output: 0 }, thinking: GRADED_ALWAYS_THINKING, inputs: TEXT_INPUT },
  { id: 'glm-5.3-flash', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0, output: 0 }, thinking: GRADED_ALWAYS_THINKING, inputs: TEXT_INPUT },
]

const ZHIPU_MODELS: Readonly<Record<ZhipuEndpoint, readonly ModelInfo[]>> = { general: ZHIPU_GENERAL_MODELS, coding: ZHIPU_CODING_MODELS }

export const ZHIPU_NOT_FOR_CHAT: readonly RegExp[] = [/embedding/i, /rerank/i, /cogview/i, /cogvideo/i, /viduq/i, /-asr\b/i, /-tts\b/i, /realtime/i, /image/i]

export class ZhipuProvider extends OpenAIChatProvider {
  readonly id = 'zhipu'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = ZHIPU_NOT_FOR_CHAT
  override readonly thinkingRules = ZHIPU_THINKING_RULES
  override readonly modelsDevProvider: string
  override readonly billing: Provider['billing']

  constructor(apiKey: string, readonly tier: ZhipuEndpoint, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: ZHIPU_BASE_URLS[tier], baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.modelsDevProvider = ZHIPU_MODELS_DEV[tier]
    this.billing = tier === 'coding' ? 'plan' : 'metered'
  }

  catalog(): readonly ModelInfo[] {
    return ZHIPU_MODELS[this.tier]
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (level === 'off') return { thinking: { type: 'disabled' } }
    const graded = this.model(modelId)?.thinking.levels.some(isThinkingEffort) === true
    return { thinking: { type: 'enabled' }, ...(graded && level !== 'on' ? { reasoning_effort: level } : {}) }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return this.tier === 'coding' ? 'all' : 'turn'
  }
}
