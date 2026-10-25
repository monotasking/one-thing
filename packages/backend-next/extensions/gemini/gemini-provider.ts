import { GeminiProvider, positiveNumber, type ListedModel, type ModelInfo } from '@onething/backend-next/extension'

export class GeminiVendor extends GeminiProvider {
  readonly id = 'gemini'

  override readonly notForChat = GEMINI_NOT_FOR_CHAT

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
    return { id, ...(contextWindow === undefined ? {} : { contextWindow }), ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }) }
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'gemini-3.1-pro-preview', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 2, output: 12 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'gemini-3-flash-preview', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.5, output: 3 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'gemini-2.5-pro', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 1.25, output: 10 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'gemini-2.5-flash', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.3, output: 2.5 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'gemini-2.5-flash-lite', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.1, output: 0.4 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'off' }, inputs: { image: true, document: true } },
    ]
  }
}

export const GEMINI_NOT_FOR_CHAT: readonly RegExp[] = [/embedding/i, /^aqa$/i, /imagen/i, /veo/i, /-tts\b/i, /image/i, /native-audio/i, /-live\b/i, /robotics/i, /computer-use/i]
