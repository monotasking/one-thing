import type { Usage } from '@onething/contract/session-records'
import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, isThinkingEffort, type ListedModel, type ModelInfo, type Provider, type ProviderCapabilities, type ProviderStreamRequest, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

export type KimiEndpoint = 'cn' | 'global' | 'coding'

export const KIMI_BASE_URLS: Readonly<Record<KimiEndpoint, string>> = {
  cn: 'https://api.moonshot.cn/v1',
  global: 'https://api.moonshot.ai/v1',
  coding: 'https://api.kimi.com/coding/v1',
}

const ALWAYS_THINKING: ModelThinking = { levels: ['on'], default: 'on' }
const SWITCHABLE_THINKING: ModelThinking = { levels: ['off', 'on'], default: 'on' }
const K3_THINKING: ModelThinking = { levels: ['low', 'high', 'max'], default: 'max' }
const IMAGE_INPUT = { image: true, document: false } as const

const KIMI_PRESERVED_THINKING = /^(kimi-k3|kimi-k2\.\d+-code|k3)/

export const KIMI_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^kimi-k([3-9]|\d{2,})/, thinking: K3_THINKING },
  { id: /^kimi-k2\.\d+-code|thinking|^kimi-for-coding|^k\d/, thinking: ALWAYS_THINKING },
  { id: /^kimi-k2\.([6-9]|\d{2,})/, thinking: SWITCHABLE_THINKING },
]


const KIMI_PLATFORM_MODELS: readonly ModelInfo[] = [
  { id: 'kimi-k3', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3 }, thinking: K3_THINKING, inputs: IMAGE_INPUT },
  { id: 'kimi-k2.6', contextWindow: 262_144, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.95, output: 4, cacheRead: 0.16 }, thinking: SWITCHABLE_THINKING, inputs: IMAGE_INPUT },
  { id: 'kimi-k2.7-code', contextWindow: 262_144, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.95, output: 4, cacheRead: 0.19 }, thinking: ALWAYS_THINKING, inputs: IMAGE_INPUT },
  { id: 'kimi-k2.7-code-highspeed', contextWindow: 262_144, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 1.9, output: 8, cacheRead: 0.38 }, thinking: ALWAYS_THINKING, inputs: IMAGE_INPUT },
]

const KIMI_CODING_MODELS: readonly ModelInfo[] = [
  { id: 'k3', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ALWAYS_THINKING, inputs: IMAGE_INPUT },
  { id: 'k3-256k', contextWindow: 262_144, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ALWAYS_THINKING, inputs: IMAGE_INPUT },
  { id: 'kimi-for-coding', contextWindow: 1_048_576, maxOutputTokens: 32_768, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ALWAYS_THINKING, inputs: IMAGE_INPUT },
  { id: 'kimi-for-coding-highspeed', contextWindow: 262_144, maxOutputTokens: 32_768, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ALWAYS_THINKING, inputs: IMAGE_INPUT },
]

const KIMI_MODELS: Readonly<Record<KimiEndpoint, readonly ModelInfo[]>> = { cn: KIMI_PLATFORM_MODELS, global: KIMI_PLATFORM_MODELS, coding: KIMI_CODING_MODELS }

export const KIMI_MODELS_DEV: Readonly<Record<KimiEndpoint, string>> = { cn: 'moonshotai-cn', global: 'moonshotai', coding: 'kimi-code-plan-cn' }

export const KIMI_NOT_FOR_CHAT: readonly RegExp[] = [/embedding/i, /image/i, /-tts\b/i]

export class KimiProvider extends OpenAIChatProvider {
  readonly id = 'kimi'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = KIMI_NOT_FOR_CHAT
  override readonly thinkingRules = KIMI_THINKING_RULES
  override readonly modelsDevProvider: string
  override readonly billing: Provider['billing']

  constructor(apiKey: string, readonly tier: KimiEndpoint, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: KIMI_BASE_URLS[tier], baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.modelsDevProvider = KIMI_MODELS_DEV[tier]
    this.billing = tier === 'coding' ? 'plan' : 'metered'
  }

  catalog(): readonly ModelInfo[] {
    return KIMI_MODELS[this.tier]
  }

  protected override requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const body = super.requestBody(request)
    delete body.temperature
    return body
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    if (listed === null || typeof raw.supports_reasoning !== 'boolean') return listed
    return { ...listed, thinking: { thinks: raw.supports_reasoning } }
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (level === 'on' || !gradedByEffort(this.model(modelId)?.thinking)) return { thinking: { type: level === 'off' ? 'disabled' : 'enabled' } }
    return { reasoning_effort: level === 'off' ? 'none' : level }
  }

  protected override reasoningReplay(modelId: string): ReasoningReplay {
    return KIMI_PRESERVED_THINKING.test(modelId) ? 'all' : 'turn'
  }

  protected override parseUsage(raw: Record<string, unknown> | null | undefined): Usage {
    const base = super.parseUsage(raw)
    const topLevelCached = raw?.cached_tokens
    return typeof topLevelCached === 'number' ? { ...base, cachedInputTokens: topLevelCached } : base
  }
}

function gradedByEffort(thinking: ModelThinking | undefined): boolean {
  return thinking !== undefined && thinking.levels.some(isThinkingEffort)
}
