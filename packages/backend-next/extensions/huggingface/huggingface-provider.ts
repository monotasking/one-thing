import type { ModelThinking } from '@onething/contract/stages'
import { OpenAIChatProvider, positiveNumber, type ListedModel, type ModelInfo, type ProviderCapabilities, type ReasoningReplay } from '@onething/backend-next/extension'

const LOW_HIGH_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'high' }
const OFF_LOW_HIGH_MAX: ModelThinking = { levels: ['off', 'low', 'high', 'max'], default: 'high' }
const QWEN_THINKING: ModelThinking = { levels: ['off', 'low', 'medium', 'xhigh'], default: 'medium' }
const IMAGE_INPUT = { image: true, document: false } as const

const HUGGINGFACE_MODELS: readonly ModelInfo[] = [
  { id: 'moonshotai/Kimi-K3.1-Pro', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 0.94, output: 4.91, cacheRead: 0.08 }, thinking: LOW_HIGH_MAX, inputs: IMAGE_INPUT },
  { id: 'zai-org/GLM-5.3', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.4, output: 0.8, cacheRead: 0.03 }, thinking: LOW_HIGH_MAX, inputs: { image: false, document: false } },
  { id: 'deepseek-ai/DeepSeek-V4.1-Flash', contextWindow: 1_048_576, maxOutputTokens: 384_000, pricePerMillionTokens: { input: 0.05, output: 0.24, cacheRead: 0.018 }, thinking: OFF_LOW_HIGH_MAX, inputs: IMAGE_INPUT },
  { id: 'Qwen/Qwen3.8-27B', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.04, output: 1.35, cacheRead: 0.018 }, thinking: QWEN_THINKING, inputs: IMAGE_INPUT },
]

interface HuggingfaceListedModel {
  readonly architecture?: { readonly input_modalities?: readonly string[] }
  readonly providers?: readonly { readonly status?: string; readonly supports_tools?: boolean; readonly context_length?: number }[]
}

export class HuggingfaceProvider extends OpenAIChatProvider {
  readonly id = 'huggingface'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly modelsDevProvider = 'huggingface'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://router.huggingface.co/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return HUGGINGFACE_MODELS
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    if (listed === null) return null
    const { architecture, providers = [] } = raw as HuggingfaceListedModel
    const windows = providers.filter((one) => one.status === 'live' && one.supports_tools === true).flatMap((one) => positiveNumber(one.context_length) ?? [])
    return {
      ...listed,
      ...(windows.length === 0 ? {} : { contextWindow: Math.min(...windows) }),
      ...(architecture?.input_modalities === undefined ? {} : { inputs: { image: architecture.input_modalities.includes('image'), document: false } }),
    }
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    const text = delta.reasoning_content ?? delta.reasoning
    return typeof text === 'string' ? text : null
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}
