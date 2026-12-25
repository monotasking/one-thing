import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, ProviderHttpError, positiveNumber, type ListedModel, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

const KIMI_THINKING: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'max'], default: 'max' }
const DEEPSEEK_THINKING: ModelThinking = { levels: ['off', 'low', 'high', 'max'], default: 'high' }
const GLM_THINKING: ModelThinking = { levels: ['low', 'high', 'max'], default: 'max' }
const GRADED_TO_MAX: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'high' }
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

export const TOGETHER_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /Kimi-K3/i, thinking: KIMI_THINKING },
  { id: /DeepSeek-V4/i, thinking: DEEPSEEK_THINKING },
  { id: /GLM-5\.[3-9]/i, thinking: GLM_THINKING },
  { id: /Step-5|MiniMax-M(3\.[1-9]|[4-9])/i, thinking: GRADED_TO_MAX },
]

export const TOGETHER_NOT_FOR_CHAT: readonly RegExp[] = [/embed/i, /rerank/i, /flux/i, /whisper/i, /guard/i, /-tts/i]

const CHAT_TYPES: readonly unknown[] = ['chat', 'language', undefined]

const TOGETHER_MODELS: readonly ModelInfo[] = [
  { id: 'moonshotai/Kimi-K3.1-Pro', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.2 }, thinking: KIMI_THINKING, inputs: IMAGE_INPUT },
  { id: 'zai-org/GLM-5.3', contextWindow: 1_048_575, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 1.26, output: 3.96, cacheRead: 0.234 }, thinking: GLM_THINKING, inputs: TEXT_INPUT },
  { id: 'stepfun-ai/Step-5', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 1, output: 2.7, cacheRead: 0.1 }, thinking: GRADED_TO_MAX, inputs: IMAGE_INPUT },
  { id: 'MiniMaxAI/MiniMax-M3.1-Flash', contextWindow: 1_048_576, maxOutputTokens: 524_288, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.015 }, thinking: GRADED_TO_MAX, inputs: IMAGE_INPUT },
  { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1214', contextWindow: 1_048_576, maxOutputTokens: 384_000, pricePerMillionTokens: { input: 0.24, output: 0.96, cacheRead: 0.0048 }, thinking: DEEPSEEK_THINKING, inputs: IMAGE_INPUT },
]

export class TogetherProvider extends OpenAIChatProvider {
  readonly id = 'together'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = TOGETHER_NOT_FOR_CHAT
  override readonly thinkingRules = TOGETHER_THINKING_RULES
  override readonly modelsDevProvider = 'togetherai'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.together.ai/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return TOGETHER_MODELS
  }

  override async listModels(signal: AbortSignal): Promise<readonly ListedModel[]> {
    if (this.keyMissing()) throw new ProviderHttpError(this.id, 401, '没有配置这家服务商的 API 钥匙')
    const response = await (this.options.fetch ?? fetch)(`${this.endpoint.current}/models`, { signal, headers: { authorization: `Bearer ${this.options.apiKey}` } })
    if (!response.ok) throw new ProviderHttpError(this.id, response.status, await response.text())
    const body: unknown = await response.json()
    return this.listedModelsOf(Array.isArray(body) ? body : [])
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    if (listed === null || !CHAT_TYPES.includes(raw.type)) return null
    const pricing = (raw.pricing ?? {}) as { readonly input?: unknown; readonly output?: unknown; readonly cached_input?: unknown }
    const input = positiveNumber(pricing.input)
    const output = positiveNumber(pricing.output)
    const cacheRead = positiveNumber(pricing.cached_input)
    return input === undefined || output === undefined || cacheRead === undefined ? listed : { ...listed, pricePerMillionTokens: { input, output, cacheRead } }
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    if (level === 'off') return { reasoning: { enabled: false } }
    return level === 'on' ? { reasoning: { enabled: true } } : { reasoning_effort: level }
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return super.reasoningDelta(delta) ?? (typeof delta.reasoning === 'string' ? delta.reasoning : null)
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}
