import type { Usage } from '@onething/contract/session-records'
import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { NO_THINKING, OpenAIChatProvider, budgetGradeOf, isThinkingEffort, type ModelInfo, type Provider, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

export type QwenEndpoint = 'cn' | 'intl' | 'coding'

export const QWEN_BASE_URLS: Readonly<Record<QwenEndpoint, string>> = {
  cn: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  intl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  coding: 'https://coding.dashscope.aliyuncs.com/v1',
}

const GRADED_THINKING: ModelThinking = { levels: ['off', 'low', 'medium', 'xhigh'], default: 'xhigh' }
const GRADED_ALWAYS_THINKING: ModelThinking = { levels: ['low', 'medium', 'xhigh'], default: 'xhigh' }
const QWEN4_THINKING: ModelThinking = { levels: ['off', 'low', 'high', 'xhigh'], default: 'high' }
const ON_BY_DEFAULT_THINKING: ModelThinking = { levels: ['off', 'on'], default: 'on' }
const OFF_BY_DEFAULT_THINKING: ModelThinking = { levels: ['off', 'on'], default: 'off' }
const ALWAYS_THINKING: ModelThinking = { levels: ['on'], default: 'on' }

export const QWEN_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /-instruct|^qwen3-coder|^qwen-(max|vl|coder|mt|long)|^qwen2/, thinking: NO_THINKING },
  { id: /^qwen([4-9]|\d{2,})-/, thinking: QWEN4_THINKING },
  { id: /^qwen3\.([8-9]|\d{2,})-\d+(\.\d+)?t-/, thinking: GRADED_ALWAYS_THINKING },
  { id: /^qwen3\.([8-9]|\d{2,})/, thinking: GRADED_THINKING },
  { id: /-thinking|^qwq|^qvq|^qwen3\.\d+-max-preview/, thinking: ALWAYS_THINKING },
  { id: /^qwen3\.\d+/, thinking: ON_BY_DEFAULT_THINKING },
  { id: /^qwen3-max|^qwen-(plus|flash|turbo)/, thinking: OFF_BY_DEFAULT_THINKING },
  { id: /^qwen3-/, thinking: ON_BY_DEFAULT_THINKING },
]
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

const QWEN_EFFORT_FAMILY = /^qwen3\.([8-9]|\d{2,})/
const QWEN_NAMED_EFFORTS = /^qwen(3\.([8-9]|\d{2,})|([4-9]|\d{2,})-)/

const QWEN_BUDGET: Readonly<Record<'low' | 'medium', number>> = { low: 4_096, medium: 16_384 }

export const QWEN_MODELS_DEV: Readonly<Record<QwenEndpoint, string>> = { cn: 'alibaba-cn', intl: 'alibaba', coding: 'alibaba-coding-plan-cn' }

const QWEN_CN_MODELS: readonly ModelInfo[] = [
  { id: 'qwen3.8-max', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.77744, output: 5.33231, cacheRead: 0.22218, cacheWrite: 2.22179 }, thinking: GRADED_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3.8-flash', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.11875, output: 0.40073, cacheRead: 0.014844, cacheWrite: 0.185547 }, thinking: GRADED_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3.7-max', contextWindow: 1_000_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 2.5, output: 7.5, cacheRead: 0.5, cacheWrite: 3.125 }, thinking: ON_BY_DEFAULT_THINKING, inputs: TEXT_INPUT },
  { id: 'qwen3.7-plus', contextWindow: 1_000_000, maxOutputTokens: 64_000, pricePerMillionTokens: { input: 0.5, output: 3 }, thinking: ON_BY_DEFAULT_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3.7-flash', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.02962, output: 0.1185, cacheRead: 0.005924, cacheWrite: 0.03703, longContext: [{ aboveInputTokens: 32_000, input: 0.08887, output: 0.35549, cacheRead: 0.017774, cacheWrite: 0.11109 }, { aboveInputTokens: 256_000, input: 0.17774, output: 0.71098, cacheRead: 0.035548, cacheWrite: 0.22218 }] }, thinking: ON_BY_DEFAULT_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3-max', contextWindow: 262_144, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.359, output: 1.434 }, thinking: OFF_BY_DEFAULT_THINKING, inputs: TEXT_INPUT },
  { id: 'qwen3-coder-plus', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.574, output: 2.296 }, thinking: NO_THINKING, inputs: TEXT_INPUT },
]

const QWEN_INTL_MODELS: readonly ModelInfo[] = [
  { id: 'qwen3.8-max', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 2, output: 6, cacheRead: 0.25, cacheWrite: 2.5 }, thinking: GRADED_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3.8-flash', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.15, output: 0.47 }, thinking: GRADED_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3.7-max', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 2.5, output: 7.5, cacheRead: 0.5, cacheWrite: 3.125 }, thinking: ON_BY_DEFAULT_THINKING, inputs: TEXT_INPUT },
  { id: 'qwen3.7-plus', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.4, output: 1.6 }, thinking: ON_BY_DEFAULT_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3.7-flash', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.03, output: 0.13, cacheRead: 0.006, cacheWrite: 0.0375, longContext: [{ aboveInputTokens: 32_000, input: 0.1, output: 0.4, cacheRead: 0.02, cacheWrite: 0.125 }, { aboveInputTokens: 256_000, input: 0.2, output: 0.8, cacheRead: 0.04, cacheWrite: 0.25 }] }, thinking: ON_BY_DEFAULT_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3-max', contextWindow: 262_144, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 1.2, output: 6 }, thinking: OFF_BY_DEFAULT_THINKING, inputs: TEXT_INPUT },
  { id: 'qwen3-coder-plus', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 1, output: 5 }, thinking: NO_THINKING, inputs: TEXT_INPUT },
]

const QWEN_CODING_MODELS: readonly ModelInfo[] = [
  { id: 'qwen3.7-plus', contextWindow: 1_000_000, maxOutputTokens: 64_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ON_BY_DEFAULT_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3.6-plus', contextWindow: 1_000_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ON_BY_DEFAULT_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3.5-plus', contextWindow: 1_000_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0, output: 0 }, thinking: ON_BY_DEFAULT_THINKING, inputs: IMAGE_INPUT },
  { id: 'qwen3-max-2026-01-23', contextWindow: 262_144, maxOutputTokens: 32_768, pricePerMillionTokens: { input: 0, output: 0 }, thinking: OFF_BY_DEFAULT_THINKING, inputs: TEXT_INPUT },
  { id: 'qwen3-coder-plus', contextWindow: 1_000_000, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0, output: 0 }, thinking: NO_THINKING, inputs: TEXT_INPUT },
  { id: 'qwen3-coder-next', contextWindow: 262_144, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0, output: 0 }, thinking: NO_THINKING, inputs: TEXT_INPUT },
]

const QWEN_MODELS: Readonly<Record<QwenEndpoint, readonly ModelInfo[]>> = { cn: QWEN_CN_MODELS, intl: QWEN_INTL_MODELS, coding: QWEN_CODING_MODELS }

export const QWEN_NOT_FOR_CHAT: readonly RegExp[] = [/embedding/i, /rerank/i, /paraformer/i, /sensevoice/i, /cosyvoice/i, /sambert/i, /-tts\b/i, /-asr\b/i, /realtime/i, /livetranslate/i, /wan[x\d]/i, /image/i, /-vc\b/i, /farui/i]

export class QwenProvider extends OpenAIChatProvider {
  readonly id = 'qwen'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = QWEN_NOT_FOR_CHAT
  override readonly thinkingRules = QWEN_THINKING_RULES
  override readonly modelsDevProvider: string
  override readonly billing: Provider['billing']

  constructor(apiKey: string, readonly tier: QwenEndpoint, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: QWEN_BASE_URLS[tier], baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.modelsDevProvider = QWEN_MODELS_DEV[tier]
    this.billing = tier === 'coding' ? 'plan' : 'metered'
  }

  catalog(): readonly ModelInfo[] {
    return QWEN_MODELS[this.tier]
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (level === 'off') return { enable_thinking: false }
    if (level === 'on') return { enable_thinking: true }
    if (QWEN_NAMED_EFFORTS.test(modelId)) return { enable_thinking: true, reasoning_effort: level }
    const graded = this.model(modelId)?.thinking.levels.some(isThinkingEffort) === true
    const grade = budgetGradeOf(level)
    return { enable_thinking: true, ...(graded && grade !== 'high' ? { thinking_budget: QWEN_BUDGET[grade] } : {}) }
  }

  protected override reasoningReplay(modelId: string): ReasoningReplay {
    return QWEN_EFFORT_FAMILY.test(modelId) ? 'all' : 'none'
  }

  protected override parseUsage(raw: Record<string, unknown> | null | undefined): Usage {
    const base = super.parseUsage(raw)
    const topLevelCached = raw?.cached_tokens
    return base.cachedInputTokens === undefined && typeof topLevelCached === 'number' ? { ...base, cachedInputTokens: topLevelCached } : base
  }
}
