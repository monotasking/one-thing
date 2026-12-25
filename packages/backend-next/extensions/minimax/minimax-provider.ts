import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

export type MinimaxEndpoint = 'cn' | 'global'

export const MINIMAX_BASE_URLS: Readonly<Record<MinimaxEndpoint, string>> = {
  cn: 'https://api.minimax.cn/v1',
  global: 'https://api.minimax.io/v1',
}

export const MINIMAX_MODELS_DEV: Readonly<Record<MinimaxEndpoint, string>> = { cn: 'minimax-cn', global: 'minimax' }

const ALWAYS_GRADED: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'max' }
const SWITCHABLE: ModelThinking = { levels: ['off', 'on'], default: 'on' }
const DEEPSEEK_THINKING: ModelThinking = { levels: ['off', 'low', 'high', 'max'], default: 'high' }
const IMAGE_INPUT = { image: true, document: false } as const

export const MINIMAX_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^MiniMax-M(3\.[1-9]|[4-9])/i, thinking: ALWAYS_GRADED },
  { id: /^MiniMax-M3/i, thinking: SWITCHABLE },
  { id: /^DeepSeek/i, thinking: DEEPSEEK_THINKING },
]

export const MINIMAX_NOT_FOR_CHAT: readonly RegExp[] = [/speech/i, /hailuo/i, /video/i, /image/i, /music/i, /embo/i, /^[TIS]2V/i]

const MINIMAX_CN_MODELS: readonly ModelInfo[] = [
  { id: 'MiniMax-M4', contextWindow: 1_000_000, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.7491, output: 2.9963, cacheRead: 0.0449 }, thinking: ALWAYS_GRADED, inputs: IMAGE_INPUT },
  { id: 'MiniMax-M4-Highspeed', contextWindow: 1_000_000, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 1.4981, output: 5.9925, cacheRead: 0.0899 }, thinking: ALWAYS_GRADED, inputs: IMAGE_INPUT },
  { id: 'MiniMax-M3.1-Flash', contextWindow: 1_000_000, maxOutputTokens: 524_288, pricePerMillionTokens: { input: 0.1494, output: 0.5976, cacheRead: 0.0149 }, thinking: ALWAYS_GRADED, inputs: IMAGE_INPUT },
  { id: 'MiniMax-M3', contextWindow: 1_000_000, maxOutputTokens: 524_288, pricePerMillionTokens: { input: 0.3137, output: 1.2549, cacheRead: 0.0627, longContext: [{ aboveInputTokens: 512_000, input: 0.6275, output: 2.5098, cacheRead: 0.1255 }] }, thinking: SWITCHABLE, inputs: IMAGE_INPUT },
  { id: 'DeepSeek-Flash', contextWindow: 1_000_000, maxOutputTokens: 393_216, pricePerMillionTokens: { input: 0.1498, output: 0.5993, cacheRead: 0.003 }, thinking: DEEPSEEK_THINKING, inputs: IMAGE_INPUT },
]

const MINIMAX_GLOBAL_MODELS: readonly ModelInfo[] = [
  { id: 'MiniMax-M4', contextWindow: 1_000_000, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.8, output: 3.1, cacheRead: 0.05 }, thinking: ALWAYS_GRADED, inputs: IMAGE_INPUT },
  { id: 'MiniMax-M4-Highspeed', contextWindow: 1_000_000, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 1.6, output: 6.2, cacheRead: 0.1 }, thinking: ALWAYS_GRADED, inputs: IMAGE_INPUT },
  { id: 'MiniMax-M3.1-Flash', contextWindow: 1_000_000, maxOutputTokens: 524_288, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.015 }, thinking: ALWAYS_GRADED, inputs: IMAGE_INPUT },
  { id: 'MiniMax-M3', contextWindow: 1_000_000, maxOutputTokens: 524_288, pricePerMillionTokens: { input: 0.3, output: 1.2, cacheRead: 0.06, longContext: [{ aboveInputTokens: 512_000, input: 0.6, output: 2.4, cacheRead: 0.12 }] }, thinking: SWITCHABLE, inputs: IMAGE_INPUT },
  { id: 'DeepSeek-Flash', contextWindow: 1_000_000, maxOutputTokens: 393_216, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.003 }, thinking: DEEPSEEK_THINKING, inputs: IMAGE_INPUT },
]

const MINIMAX_MODELS: Readonly<Record<MinimaxEndpoint, readonly ModelInfo[]>> = { cn: MINIMAX_CN_MODELS, global: MINIMAX_GLOBAL_MODELS }

export class MinimaxProvider extends OpenAIChatProvider {
  readonly id = 'minimax'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = MINIMAX_NOT_FOR_CHAT
  override readonly thinkingRules = MINIMAX_THINKING_RULES
  override readonly modelsDevProvider: string

  constructor(apiKey: string, readonly region: MinimaxEndpoint, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: MINIMAX_BASE_URLS[region], baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.modelsDevProvider = MINIMAX_MODELS_DEV[region]
  }

  catalog(): readonly ModelInfo[] {
    return MINIMAX_MODELS[this.region]
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    if (level === 'off') return { thinking: { type: 'disabled' } }
    return level === 'on' ? { thinking: { type: 'adaptive' } } : { reasoning_effort: level }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'all'
  }
}
