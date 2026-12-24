import type { ModelThinking } from '@onething/contract/stages'
import { NO_THINKING, OpenAIResponsesProvider, type ModelInfo, type ProviderCapabilities, type ThinkingRule } from '@onething/backend-next/extension'

export class OpenAIVendor extends OpenAIResponsesProvider {
  readonly id = 'openai'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }

  override readonly notForChat = OPENAI_NOT_FOR_CHAT
  override readonly thinkingRules = OPENAI_THINKING_RULES
  override readonly modelsDevProvider = 'openai'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.openai.com/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return OPENAI_MODELS
  }
}

export const OPENAI_NOT_FOR_CHAT: readonly RegExp[] = [
  /embedding/i, /moderation/i, /whisper/i, /tts/i, /transcribe/i, /audio/i, /realtime/i, /dall-e/i, /image/i, /sora/i,
  /search/i, /computer-use/i, /^(babbage|davinci)/i, /-instruct\b/i,
]

const TO_HIGH: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'medium' }
const MINIMAL_TO_HIGH: ModelThinking = { levels: ['minimal', 'low', 'medium', 'high'], default: 'medium' }
const TO_XHIGH: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh'], default: 'medium' }
const TO_MAX: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' }
const OFF_TO_HIGH_DEFAULT_OFF: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'off' }
const OFF_TO_XHIGH_DEFAULT_OFF: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'xhigh'], default: 'off' }
const OFF_TO_XHIGH: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'xhigh'], default: 'medium' }
const OFF_TO_MAX: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' }
const ONLY_HIGH: ModelThinking = { levels: ['high'], default: 'high' }
const PRO_EFFORT: ModelThinking = { levels: ['medium', 'high', 'xhigh'], default: 'high' }
const READS_IMAGES_AND_FILES = { image: true, document: true } as const

export const OPENAI_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /-chat(-latest)?$|-instant\b|^gpt-[34]|^chatgpt-/, thinking: NO_THINKING },
  { id: /^gpt-5-pro/, thinking: ONLY_HIGH },
  { id: /^gpt-5\.\d+-pro/, thinking: PRO_EFFORT },
  { id: /^gpt-5\.([2-9]|\d{2,})-codex/, thinking: TO_XHIGH },
  { id: /codex/, thinking: TO_HIGH },
  { id: /^gpt-5(-|$)/, thinking: MINIMAL_TO_HIGH },
  { id: /^gpt-5\.1(?!\d)/, thinking: OFF_TO_HIGH_DEFAULT_OFF },
  { id: /^gpt-5\.[2-4](?!\d)/, thinking: OFF_TO_XHIGH_DEFAULT_OFF },
  { id: /^gpt-5\.5(?!\d)/, thinking: OFF_TO_XHIGH },
  { id: /^gpt-5\.\d+/, thinking: OFF_TO_MAX },
  { id: /^gpt-([6-9]|\d{2,})/, thinking: TO_MAX },
  { id: /^o\d/, thinking: TO_HIGH },
]

const OPENAI_MODELS: readonly ModelInfo[] = [
  { id: 'gpt-5.6-sol', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20 }, thinking: OFF_TO_MAX, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.6-terra', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.5, longContext: [{ aboveInputTokens: 272_000, input: 4, output: 18, cacheRead: 0.4, cacheWrite: 5 }] }, thinking: OFF_TO_MAX, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.6-luna', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25, longContext: [{ aboveInputTokens: 272_000, input: 0.4, output: 1.8, cacheRead: 0.04, cacheWrite: 0.5 }] }, thinking: OFF_TO_MAX, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.5', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 5, output: 30, cacheRead: 0.5, longContext: [{ aboveInputTokens: 272_000, input: 10, output: 45, cacheRead: 1 }] }, thinking: OFF_TO_XHIGH, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.4', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2.5, output: 15, cacheRead: 0.25, longContext: [{ aboveInputTokens: 272_000, input: 5, output: 22.5, cacheRead: 0.5 }] }, thinking: OFF_TO_XHIGH_DEFAULT_OFF, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.4-mini', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.75, output: 4.5, cacheRead: 0.075 }, thinking: OFF_TO_XHIGH_DEFAULT_OFF, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.4-nano', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.2, output: 1.25, cacheRead: 0.02 }, thinking: OFF_TO_XHIGH_DEFAULT_OFF, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.2', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1.75, output: 14, cacheRead: 0.175 }, thinking: OFF_TO_XHIGH_DEFAULT_OFF, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.1', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1.25, output: 10, cacheRead: 0.125 }, thinking: OFF_TO_HIGH_DEFAULT_OFF, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1.25, output: 10 }, thinking: MINIMAL_TO_HIGH, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5-mini', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.25, output: 2 }, thinking: MINIMAL_TO_HIGH, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5-nano', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.05, output: 0.4 }, thinking: MINIMAL_TO_HIGH, inputs: READS_IMAGES_AND_FILES },
  { id: 'o3', contextWindow: 200_000, maxOutputTokens: 100_000, pricePerMillionTokens: { input: 2, output: 8 }, thinking: TO_HIGH, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-4.1', contextWindow: 1_047_576, maxOutputTokens: 32_768, pricePerMillionTokens: { input: 2, output: 8, cacheRead: 0.5 }, thinking: NO_THINKING, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-4o', contextWindow: 128_000, maxOutputTokens: 16_384, pricePerMillionTokens: { input: 2.5, output: 10, cacheRead: 1.25 }, thinking: NO_THINKING, inputs: READS_IMAGES_AND_FILES },
]
