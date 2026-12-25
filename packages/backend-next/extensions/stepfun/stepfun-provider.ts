import type { ModelThinking } from '@onething/contract/stages'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

export type StepfunEndpoint = 'cn' | 'global'

export const STEPFUN_BASE_URLS: Readonly<Record<StepfunEndpoint, string>> = {
  cn: 'https://api.stepfun.com/v1',
  global: 'https://api.stepfun.ai/v1',
}

export const STEPFUN_MODELS_DEV: Readonly<Record<StepfunEndpoint, string>> = { cn: 'stepfun', global: 'stepfun-ai' }

const TO_MAX: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' }
const TO_HIGH: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'high' }
const LOW_OR_HIGH: ModelThinking = { levels: ['low', 'high'], default: 'high' }
const DEEPSEEK_THINKING: ModelThinking = { levels: ['off', 'low', 'high', 'max'], default: 'high' }
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

export const STEPFUN_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^step-(5-preview|3\.7)/, thinking: TO_HIGH },
  { id: /^step-5/, thinking: TO_MAX },
  { id: /^step-3\.5/, thinking: LOW_OR_HIGH },
  { id: /^deepseek/, thinking: DEEPSEEK_THINKING },
]

export const STEPFUN_NOT_FOR_CHAT: readonly RegExp[] = [/audio/i, /-tts/i, /-asr/i, /image/i, /step-1x/i, /step-2x/i, /video/i, /realtime/i, /embedding/i]

const STEPFUN_CN_MODELS: readonly ModelInfo[] = [
  { id: 'step-5', contextWindow: 1_000_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 1.05043, output: 3.00124, cacheRead: 0.10504 }, thinking: TO_MAX, inputs: IMAGE_INPUT },
  { id: 'step-3.7-flash', contextWindow: 256_000, maxOutputTokens: 256_000, pricePerMillionTokens: { input: 0.20175, output: 1.21052, cacheRead: 0.04035 }, thinking: TO_HIGH, inputs: IMAGE_INPUT },
  { id: 'step-3.5-flash', contextWindow: 256_000, maxOutputTokens: 256_000, pricePerMillionTokens: { input: 0.10461, output: 0.31384, cacheRead: 0.02092 }, thinking: LOW_OR_HIGH, inputs: TEXT_INPUT },
]

const STEPFUN_GLOBAL_MODELS: readonly ModelInfo[] = [
  { id: 'step-5', contextWindow: 1_000_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 1, output: 2.7, cacheRead: 0.1 }, thinking: TO_MAX, inputs: IMAGE_INPUT },
  { id: 'step-3.7-flash', contextWindow: 256_000, maxOutputTokens: 256_000, pricePerMillionTokens: { input: 0.2, output: 1.15, cacheRead: 0.04 }, thinking: TO_HIGH, inputs: IMAGE_INPUT },
  { id: 'step-3.5-flash', contextWindow: 256_000, maxOutputTokens: 256_000, pricePerMillionTokens: { input: 0.1, output: 0.3, cacheRead: 0.02 }, thinking: LOW_OR_HIGH, inputs: TEXT_INPUT },
]

const STEPFUN_MODELS: Readonly<Record<StepfunEndpoint, readonly ModelInfo[]>> = { cn: STEPFUN_CN_MODELS, global: STEPFUN_GLOBAL_MODELS }

export class StepfunProvider extends OpenAIChatProvider {
  readonly id = 'stepfun'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = STEPFUN_NOT_FOR_CHAT
  override readonly thinkingRules = STEPFUN_THINKING_RULES
  override readonly modelsDevProvider: string

  constructor(apiKey: string, readonly region: StepfunEndpoint, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: STEPFUN_BASE_URLS[region], baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.modelsDevProvider = STEPFUN_MODELS_DEV[region]
  }

  catalog(): readonly ModelInfo[] {
    return STEPFUN_MODELS[this.region]
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}
