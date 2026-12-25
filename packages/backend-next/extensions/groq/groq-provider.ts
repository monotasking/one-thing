import type { ModelThinking } from '@onething/contract/stages'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities, type ThinkingRule } from '@onething/backend-next/extension'

const GRADED: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'medium' }
const OFF_UNTIL_ASKED: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'off' }
const MUSE_THINKING: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh'], default: 'xhigh' }
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

export const GROQ_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /gpt-oss/, thinking: GRADED },
  { id: /qwen3/, thinking: OFF_UNTIL_ASKED },
  { id: /muse-spark/i, thinking: MUSE_THINKING },
]

export const GROQ_NOT_FOR_CHAT: readonly RegExp[] = [/whisper/i, /orpheus/i, /-tts/i, /guard/i, /safeguard/i]

const GROQ_MODELS: readonly ModelInfo[] = [
  { id: 'openai/gpt-oss-120b', contextWindow: 131_072, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.33, output: 0.71, cacheRead: 0.17 }, thinking: GRADED, inputs: TEXT_INPUT },
  { id: 'openai/gpt-oss-20b', contextWindow: 131_072, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.17, output: 0.36, cacheRead: 0.09 }, thinking: GRADED, inputs: TEXT_INPUT },
  { id: 'qwen/qwen3.8-27b', contextWindow: 131_072, maxOutputTokens: 16_384, pricePerMillionTokens: { input: 0.8, output: 4 }, thinking: OFF_UNTIL_ASKED, inputs: IMAGE_INPUT },
]

export class GroqProvider extends OpenAIChatProvider {
  readonly id = 'groq'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = GROQ_NOT_FOR_CHAT
  override readonly thinkingRules = GROQ_THINKING_RULES
  override readonly modelsDevProvider = 'groq'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.groq.com/openai/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return GROQ_MODELS
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.reasoning === 'string' ? delta.reasoning : null
  }
}
