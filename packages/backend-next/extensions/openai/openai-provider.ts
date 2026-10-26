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

const EFFORT_ONLY: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'medium' }
const EFFORT_OR_NONE: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }
const EFFORT_OR_NONE_SERVER_DEFAULT_NONE: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'off' }
const ONLY_HIGH: ModelThinking = { levels: ['high'], default: 'high' }
const PRO_EFFORT: ModelThinking = { levels: ['medium', 'high'], default: 'high' }
const READS_IMAGES_AND_FILES = { image: true, document: true } as const

export const OPENAI_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /-chat(-latest)?$|-instant\b|^gpt-[34]|^chatgpt-/, thinking: NO_THINKING },
  { id: /^gpt-5-pro/, thinking: ONLY_HIGH },
  { id: /^gpt-5\.\d+-pro/, thinking: PRO_EFFORT },
  { id: /codex/, thinking: EFFORT_ONLY },
  { id: /^gpt-5(-|$)/, thinking: EFFORT_ONLY },
  { id: /^gpt-5\.[1-4](?!\d)/, thinking: EFFORT_OR_NONE_SERVER_DEFAULT_NONE },
  { id: /^gpt-5\.\d+/, thinking: EFFORT_OR_NONE },
  { id: /^gpt-([6-9]|\d{2,})/, thinking: EFFORT_ONLY },
  { id: /^o\d/, thinking: EFFORT_ONLY },
]

const OPENAI_MODELS: readonly ModelInfo[] = [
  { id: 'gpt-5.6-sol', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20 }, thinking: EFFORT_OR_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.6-terra', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 12 }, thinking: EFFORT_OR_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.6-luna', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.2, output: 1.2 }, thinking: EFFORT_OR_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.5', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 5, output: 30 }, thinking: EFFORT_OR_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.4', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2.5, output: 15 }, thinking: EFFORT_OR_NONE_SERVER_DEFAULT_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.4-mini', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.75, output: 4.5 }, thinking: EFFORT_OR_NONE_SERVER_DEFAULT_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.4-nano', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.2, output: 1.25 }, thinking: EFFORT_OR_NONE_SERVER_DEFAULT_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.2', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1.75, output: 14 }, thinking: EFFORT_OR_NONE_SERVER_DEFAULT_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5.1', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1.25, output: 10 }, thinking: EFFORT_OR_NONE_SERVER_DEFAULT_NONE, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1.25, output: 10 }, thinking: EFFORT_ONLY, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5-mini', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.25, output: 2 }, thinking: EFFORT_ONLY, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-5-nano', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 0.05, output: 0.4 }, thinking: EFFORT_ONLY, inputs: READS_IMAGES_AND_FILES },
  { id: 'o3', contextWindow: 200_000, maxOutputTokens: 100_000, pricePerMillionTokens: { input: 2, output: 8 }, thinking: EFFORT_ONLY, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-4.1', contextWindow: 1_047_576, maxOutputTokens: 32_768, pricePerMillionTokens: { input: 2, output: 8 }, thinking: NO_THINKING, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-4o', contextWindow: 128_000, maxOutputTokens: 16_384, pricePerMillionTokens: { input: 2.5, output: 10 }, thinking: NO_THINKING, inputs: READS_IMAGES_AND_FILES },
]
