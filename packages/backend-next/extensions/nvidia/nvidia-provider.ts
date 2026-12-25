import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, isThinkingEffort, type ModelInfo, type ProviderCapabilities, type ReasoningReplay } from '@onething/backend-next/extension'

export const NVIDIA_NOT_FOR_CHAT: readonly RegExp[] = [
  /embed/i, /rerank/i, /tts/i, /asr/i, /parakeet/i, /studiovoice/i, /translate/i, /safety|guard/i, /detect/i, /gliner/i, /starcoder/i, /image/i, /flux/i, /calibration/i, /reward/i, /\bnvclip\b/i,
]

const FREE = { input: 0, output: 0 } as const
const LOW_HIGH_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'high' }
const NEMOTRON_ULTRA: ModelThinking = { levels: ['off', 'medium', 'high'], default: 'high' }
const ON_OFF: ModelThinking = { levels: ['off', 'on'], default: 'on' }

const NVIDIA_MODELS: readonly ModelInfo[] = [
  { id: 'nvidia/nemotron-3-ultra-550b-a55b', contextWindow: 1_000_000, maxOutputTokens: 65_536, pricePerMillionTokens: FREE, thinking: NEMOTRON_ULTRA, inputs: { image: false, document: false } },
  { id: 'moonshotai/kimi-k3.1-pro', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: FREE, thinking: LOW_HIGH_MAX, inputs: { image: true, document: false } },
  { id: 'z-ai/glm-5.3-flash', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: FREE, thinking: LOW_HIGH_MAX, inputs: { image: true, document: false } },
  { id: 'qwen/qwen4-35b-a3b', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: FREE, thinking: ON_OFF, inputs: { image: true, document: false } },
]

export class NvidiaProvider extends OpenAIChatProvider {
  readonly id = 'nvidia'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = NVIDIA_NOT_FOR_CHAT
  override readonly modelsDevProvider = 'nvidia'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://integrate.api.nvidia.com/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return NVIDIA_MODELS
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    const graded = this.model(modelId)?.thinking.levels.some(isThinkingEffort) === true
    return graded ? super.thinkingBody(level, modelId) : { chat_template_kwargs: { enable_thinking: level !== 'off' } }
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    const text = delta.reasoning_content ?? delta.reasoning
    return typeof text === 'string' ? text : null
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}
