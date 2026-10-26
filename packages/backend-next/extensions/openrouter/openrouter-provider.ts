import type { ThinkingLevel } from '@onething/contract/stages'
import { NO_THINKING, OpenAIChatProvider, positiveNumber, type ListedModel, type ListedThinking, type ModelInfo, type ProviderCapabilities } from '@onething/backend-next/extension'

export const OPENROUTER_ATTRIBUTION_HEADERS: Readonly<Record<string, string>> = { 'HTTP-Referer': 'https://onething.app', 'X-Title': 'onething' }

export class OpenRouterVendor extends OpenAIChatProvider {
  readonly id = 'openrouter'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly modelsDevProvider = 'openrouter'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://openrouter.ai/api/v1', baseUrlOverride, apiKey, defaultHeaders: OPENROUTER_ATTRIBUTION_HEADERS, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    if (listed === null) return null
    const architecture = (raw.architecture ?? {}) as { readonly input_modalities?: unknown; readonly output_modalities?: unknown }
    const outputs = Array.isArray(architecture.output_modalities) ? architecture.output_modalities : ['text']
    if (!outputs.includes('text')) return null
    const inputs = Array.isArray(architecture.input_modalities) ? architecture.input_modalities : []
    const pricing = (raw.pricing ?? {}) as { readonly prompt?: unknown; readonly completion?: unknown }
    const perToken = { input: perMillion(pricing.prompt), output: perMillion(pricing.completion) }
    const topProvider = (raw.top_provider ?? {}) as { readonly max_completion_tokens?: unknown }
    const maxOutputTokens = positiveNumber(topProvider.max_completion_tokens) ?? listed.maxOutputTokens
    return {
      ...listed,
      ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
      ...(perToken.input === null || perToken.output === null ? {} : { pricePerMillionTokens: { input: perToken.input, output: perToken.output } }),
      inputs: { image: inputs.includes('image'), document: inputs.includes('file') },
      thinking: listedThinkingOf(raw),
    }
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'openai/gpt-5.5', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 5, output: 30 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'openai/gpt-4o', contextWindow: 128_000, maxOutputTokens: 16_384, pricePerMillionTokens: { input: 2.5, output: 10 }, thinking: NO_THINKING, inputs: { image: true, document: true } },
      { id: 'anthropic/claude-opus-5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'anthropic/claude-sonnet-5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'x-ai/grok-4.7', contextWindow: 500_000, maxOutputTokens: 450_000, pricePerMillionTokens: { input: 2, output: 6 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
    ]
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    return { reasoning: level === 'off' ? { enabled: false } : { effort: level } }
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.reasoning === 'string' ? delta.reasoning : null
  }
}

function perMillion(perToken: unknown): number | null {
  const value = typeof perToken === 'string' ? Number(perToken) : perToken
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value * 1_000_000 * 1e6) / 1e6 : null
}

const LEVEL_OF_EFFORT: Readonly<Record<string, Exclude<ThinkingLevel, 'off'>>> = { minimal: 'low', low: 'low', medium: 'medium', high: 'high', xhigh: 'high', max: 'high' }

interface ListedReasoning {
  readonly supported_efforts?: unknown
  readonly default_effort?: unknown
  readonly default_enabled?: unknown
  readonly mandatory?: unknown
}

function listedThinkingOf(raw: Readonly<Record<string, unknown>>): ListedThinking {
  const described = typeof raw.reasoning === 'object' && raw.reasoning !== null ? raw.reasoning as ListedReasoning : null
  const parameters = Array.isArray(raw.supported_parameters) ? raw.supported_parameters : []
  if (described === null && !parameters.includes('reasoning')) return { thinks: false }
  const efforts = Array.isArray(described?.supported_efforts) ? described.supported_efforts : []
  const offered = new Set(efforts.flatMap((effort) => (typeof effort === 'string' && Object.hasOwn(LEVEL_OF_EFFORT, effort) ? [LEVEL_OF_EFFORT[effort]] : [])))
  const graded = (['low', 'medium', 'high'] as const).filter((level) => offered.size === 0 || offered.has(level))
  const switchable = typeof described?.mandatory === 'boolean' ? !described.mandatory : undefined
  const effort = typeof described?.default_effort === 'string' && Object.hasOwn(LEVEL_OF_EFFORT, described.default_effort) ? LEVEL_OF_EFFORT[described.default_effort] : undefined
  const wanted = switchable === true && described?.default_enabled === false ? 'off' : effort
  return { thinks: true, graded, ...(switchable === undefined ? {} : { switchable }), ...(wanted === undefined ? {} : { default: wanted }) }
}
