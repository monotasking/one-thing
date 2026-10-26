import type { ModelThinking, ThinkingLevel } from '@onething/contract/stages'
import { GeminiProvider, positiveNumber, type ListedModel, type ModelInfo, type ThinkingRule } from '@onething/backend-next/extension'

export const GEMINI_THINKING_BUDGETS: Readonly<Record<ThinkingLevel, number>> = { off: 0, low: 1_024, medium: 8_192, high: 24_576 }

const BUDGET_FAMILY = /^gemini-2\.5-/

const ALWAYS_THINKS: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'high' }
const PRO_25: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'medium' }
const FLASH_25: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }
const FLASH_LITE_25: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'off' }
const PRO_3: ModelThinking = { levels: ['low', 'high'], default: 'high' }

export const GEMINI_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^gemini-2\.5-flash-lite/, thinking: FLASH_LITE_25 },
  { id: /^gemini-2\.5-flash/, thinking: FLASH_25 },
  { id: /^gemini-2\.5-pro/, thinking: PRO_25 },
  { id: /^gemini-3-pro/, thinking: PRO_3 },
  { id: /^gemini-([3-9]|\d{2,})/, thinking: ALWAYS_THINKS },
]

export class GeminiVendor extends GeminiProvider {
  readonly id = 'gemini'

  override readonly notForChat = GEMINI_NOT_FOR_CHAT
  override readonly thinkingRules = GEMINI_THINKING_RULES
  override readonly modelsDevProvider = 'google'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ apiKey, baseUrlOverride, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const actions = raw.supportedActions
    if (Array.isArray(actions) && !actions.includes('generateContent')) return null
    const id = typeof raw.name === 'string' ? raw.name.replace(/^models\//, '') : ''
    if (id.length === 0) return null
    const contextWindow = positiveNumber(raw.inputTokenLimit)
    const maxOutputTokens = positiveNumber(raw.outputTokenLimit)
    return { id, ...(contextWindow === undefined ? {} : { contextWindow }), ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }), ...(typeof raw.thinking === 'boolean' ? { thinking: { thinks: raw.thinking } } : {}) }
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (!BUDGET_FAMILY.test(modelId)) return super.thinkingBody(level, modelId)
    return { thinkingConfig: level === 'off' ? { thinkingBudget: 0 } : { includeThoughts: true, thinkingBudget: GEMINI_THINKING_BUDGETS[level] } }
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'gemini-3.1-pro-preview', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 2, output: 12 }, thinking: ALWAYS_THINKS, inputs: { image: true, document: true } },
      { id: 'gemini-3-flash-preview', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.5, output: 3 }, thinking: ALWAYS_THINKS, inputs: { image: true, document: true } },
      { id: 'gemini-2.5-pro', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 1.25, output: 10 }, thinking: PRO_25, inputs: { image: true, document: true } },
      { id: 'gemini-2.5-flash', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.3, output: 2.5 }, thinking: FLASH_25, inputs: { image: true, document: true } },
      { id: 'gemini-2.5-flash-lite', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.1, output: 0.4 }, thinking: FLASH_LITE_25, inputs: { image: true, document: true } },
    ]
  }
}

export const GEMINI_NOT_FOR_CHAT: readonly RegExp[] = [/embedding/i, /^aqa$/i, /imagen/i, /veo/i, /-tts\b/i, /image/i, /native-audio/i, /-live\b/i, /robotics/i, /computer-use/i]
