import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, isThinkingEffort, type ModelInfo, type ProviderCapabilities, type ReasoningReplay } from '@onething/backend-next/extension'

const OFF_HIGH: ModelThinking = { levels: ['off', 'high'], default: 'high' }
const LOW_HIGH_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'high' }
const OFF_LOW_HIGH_MAX: ModelThinking = { levels: ['off', 'low', 'high', 'max'], default: 'high' }
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

const OFF_IS_AN_EFFORT = /^(hy|kimi-)/

const TENCENT_MODELS: readonly ModelInfo[] = [
  { id: 'hy4', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.834, output: 2.501, cacheRead: 0.042 }, thinking: OFF_HIGH, inputs: IMAGE_INPUT },
  { id: 'hy4-flash', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.07, output: 0.281, cacheRead: 0.003 }, thinking: OFF_HIGH, inputs: IMAGE_INPUT },
  { id: 'glm-5.3', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.4, output: 4.4, cacheRead: 0.26 }, thinking: LOW_HIGH_MAX, inputs: TEXT_INPUT },
  { id: 'kimi-k3.1-pro', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2 }, thinking: LOW_HIGH_MAX, inputs: IMAGE_INPUT },
  { id: 'deepseek-v4.1-flash', contextWindow: 1_000_000, maxOutputTokens: 384_000, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.003 }, thinking: OFF_LOW_HIGH_MAX, inputs: IMAGE_INPUT },
]

export class TencentProvider extends OpenAIChatProvider {
  readonly id = 'tencent'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly modelsDevProvider = 'tencent-tokenhub'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://tokenhub.tencentmaas.com/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return TENCENT_MODELS
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (isThinkingEffort(level)) return { reasoning_effort: level }
    if (level === 'off' && OFF_IS_AN_EFFORT.test(modelId) && this.model(modelId)?.thinking.levels.some(isThinkingEffort) === true) return { reasoning_effort: 'none' }
    return { thinking: { type: level === 'off' ? 'disabled' : 'enabled' } }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}
