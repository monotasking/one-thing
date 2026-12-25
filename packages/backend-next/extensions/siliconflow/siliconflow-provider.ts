import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, budgetGradeOf, type BudgetGrade, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

export type SiliconflowEndpoint = 'cn' | 'global'

export const SILICONFLOW_BASE_URLS: Readonly<Record<SiliconflowEndpoint, string>> = {
  cn: 'https://api.siliconflow.cn/v1',
  global: 'https://api.siliconflow.com/v1',
}

export const SILICONFLOW_MODELS_DEV: Readonly<Record<SiliconflowEndpoint, string>> = { cn: 'siliconflow-cn', global: 'siliconflow' }

export const SILICONFLOW_THINKING_BUDGETS: Readonly<Record<BudgetGrade, number>> = { low: 4_096, medium: 16_384, high: 32_768 }

const NAMED_EFFORTS = /GLM-5|DeepSeek-V4(\.1)?-(Flash|Pro)$|Qwen3\.8-27B/i

const ALWAYS_TO_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'max' }
const SWITCHABLE_HIGH_OR_MAX: ModelThinking = { levels: ['off', 'high', 'max'], default: 'high' }
const HIGH_OR_MAX: ModelThinking = { levels: ['high', 'max'], default: 'high' }
const SWITCHABLE_TO_XHIGH: ModelThinking = { levels: ['off', 'low', 'medium', 'xhigh'], default: 'xhigh' }
const BUDGETED: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'high' }
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

export const SILICONFLOW_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /GLM-5\.[3-9]/i, thinking: ALWAYS_TO_MAX },
  { id: /GLM-5\.2/i, thinking: HIGH_OR_MAX },
  { id: /DeepSeek-V4\.1/i, thinking: SWITCHABLE_HIGH_OR_MAX },
]

export const SILICONFLOW_NOT_FOR_CHAT: readonly RegExp[] = [/embedding/i, /rerank/i, /\bbge-/i, /bce-/i, /image/i, /flux/i, /kolors/i, /stable-diffusion/i, /wan2/i, /hunyuanvideo/i, /cosyvoice/i, /fish-speech/i, /sensevoice/i, /telespeech/i, /moss-tts/i, /indextts/i, /-ocr/i]

const SILICONFLOW_CN_MODELS: readonly ModelInfo[] = [
  { id: 'zai-org/GLM-5.3', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.2, output: 4.2, cacheRead: 0.3 }, thinking: ALWAYS_TO_MAX, inputs: TEXT_INPUT },
  { id: 'zai-org/GLM-5.3-Flash', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.12, output: 0.42, cacheRead: 0.034 }, thinking: ALWAYS_TO_MAX, inputs: IMAGE_INPUT },
  { id: 'moonshotai/Kimi-K2.7-Code', contextWindow: 262_144, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.975, output: 4.048, cacheRead: 0.195 }, thinking: BUDGETED, inputs: IMAGE_INPUT },
  { id: 'Qwen/Qwen3.8-27B', contextWindow: 262_144, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.45, output: 1.8 }, thinking: SWITCHABLE_TO_XHIGH, inputs: IMAGE_INPUT },
]

const SILICONFLOW_GLOBAL_MODELS: readonly ModelInfo[] = [
  { id: 'zai-org/GLM-5.3', contextWindow: 1_049_000, maxOutputTokens: 262_000, pricePerMillionTokens: { input: 1.4, output: 4.4, cacheRead: 0.26 }, thinking: ALWAYS_TO_MAX, inputs: TEXT_INPUT },
  { id: 'zai-org/GLM-5.3-Flash', contextWindow: 1_049_000, maxOutputTokens: 262_000, pricePerMillionTokens: { input: 0.15, output: 0.5, cacheRead: 0.03 }, thinking: ALWAYS_TO_MAX, inputs: IMAGE_INPUT },
  { id: 'moonshotai/Kimi-K3', contextWindow: 1_048_576, maxOutputTokens: 262_000, pricePerMillionTokens: { input: 2.7, output: 13.5, cacheRead: 0.27 }, thinking: BUDGETED, inputs: IMAGE_INPUT },
  { id: 'deepseek-ai/DeepSeek-V4-Pro-0813', contextWindow: 1_000_000, maxOutputTokens: 384_000, pricePerMillionTokens: { input: 1.32, output: 3.96, cacheRead: 0.044 }, thinking: BUDGETED, inputs: TEXT_INPUT },
  { id: 'Qwen/Qwen3.8-2.4T-A95B', contextWindow: 1_049_000, maxOutputTokens: 131_000, pricePerMillionTokens: { input: 2, output: 6, cacheRead: 0.25 }, thinking: BUDGETED, inputs: TEXT_INPUT },
]

const SILICONFLOW_MODELS: Readonly<Record<SiliconflowEndpoint, readonly ModelInfo[]>> = { cn: SILICONFLOW_CN_MODELS, global: SILICONFLOW_GLOBAL_MODELS }

export class SiliconflowProvider extends OpenAIChatProvider {
  readonly id = 'siliconflow'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = SILICONFLOW_NOT_FOR_CHAT
  override readonly thinkingRules = SILICONFLOW_THINKING_RULES
  override readonly modelsDevProvider: string

  constructor(apiKey: string, readonly region: SiliconflowEndpoint, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: SILICONFLOW_BASE_URLS[region], baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.modelsDevProvider = SILICONFLOW_MODELS_DEV[region]
  }

  catalog(): readonly ModelInfo[] {
    return SILICONFLOW_MODELS[this.region]
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (level === 'off') return { enable_thinking: false }
    if (level === 'on') return { enable_thinking: true }
    const switchable = this.model(modelId)?.thinking.levels.includes('off') === true ? { enable_thinking: true } : {}
    return NAMED_EFFORTS.test(modelId) ? { ...switchable, reasoning_effort: level } : { ...switchable, thinking_budget: SILICONFLOW_THINKING_BUDGETS[budgetGradeOf(level)] }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}
