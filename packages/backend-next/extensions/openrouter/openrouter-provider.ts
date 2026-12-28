import type { ModelPrice } from '@onething/contract/models'
import { THINKING_LEVELS, type ThinkingEffort, type ThinkingLevel } from '@onething/contract/stages'
import { NO_THINKING, OpenAIChatProvider, isThinkingEffort, positiveNumber, type ListedModel, type ListedThinking, type ModelInfo, type ProviderCapabilities } from '@onething/backend-next/extension'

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
    const pricing = (raw.pricing ?? {}) as Parameters<typeof priceOf>[0]
    const price = priceOf(pricing)
    const topProvider = (raw.top_provider ?? {}) as { readonly max_completion_tokens?: unknown }
    const maxOutputTokens = positiveNumber(topProvider.max_completion_tokens) ?? listed.maxOutputTokens
    return {
      ...listed,
      ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
      ...(price === null ? {} : { pricePerMillionTokens: price }),
      inputs: { image: inputs.includes('image'), document: inputs.includes('file') },
      ...(Array.isArray(raw.supported_parameters) ? { tools: raw.supported_parameters.includes('tools') } : {}),
      imageOutput: outputs.includes('image'),
      thinking: listedThinkingOf(raw),
    }
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'openai/gpt-5.5', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 5, output: 30, cacheRead: 0.5, longContext: [{ aboveInputTokens: 272_000, input: 10, output: 45, cacheRead: 1 }] }, thinking: { levels: ['off', 'low', 'medium', 'high', 'xhigh'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'openai/gpt-4o', contextWindow: 128_000, maxOutputTokens: 16_384, pricePerMillionTokens: { input: 2.5, output: 10, cacheRead: 1.25 }, thinking: NO_THINKING, inputs: { image: true, document: true } },
      { id: 'anthropic/claude-opus-5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }, thinking: { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'anthropic/claude-sonnet-5.5', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, thinking: { levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'x-ai/grok-4.7', contextWindow: 500_000, maxOutputTokens: 450_000, pricePerMillionTokens: { input: 2, output: 6, cacheRead: 0.5, longContext: [{ aboveInputTokens: 200_000, input: 4, output: 12, cacheRead: 1 }] }, thinking: { levels: ['low', 'medium', 'high', 'xhigh'], default: 'high' }, inputs: { image: true, document: true } },
    ]
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    return { reasoning: level === 'off' ? { enabled: false } : level === 'on' ? { enabled: true } : { effort: level } }
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.reasoning === 'string' ? delta.reasoning : null
  }
}

function perMillion(perToken: unknown): number | null {
  const value = typeof perToken === 'string' ? Number(perToken) : perToken
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value * 1_000_000 * 1e6) / 1e6 : null
}

function priceOf(pricing: Readonly<Partial<Record<'prompt' | 'completion' | 'input_cache_read' | 'input_cache_write', unknown>>>): ModelPrice | null {
  const input = perMillion(pricing.prompt)
  const output = perMillion(pricing.completion)
  if (input === null || output === null) return null
  const cacheRead = perMillion(pricing.input_cache_read)
  const cacheWrite = perMillion(pricing.input_cache_write)
  return { input, output, ...(cacheRead === null ? {} : { cacheRead }), ...(cacheWrite === null ? {} : { cacheWrite }) }
}

const UNDESCRIBED_EFFORTS: readonly ThinkingEffort[] = ['low', 'medium', 'high']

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
  const offered: readonly unknown[] = Array.isArray(described?.supported_efforts) ? described.supported_efforts : []
  const named = THINKING_LEVELS.filter(isThinkingEffort).filter((level) => offered.includes(level))
  const graded = named.length === 0 ? UNDESCRIBED_EFFORTS : named
  const switchable = typeof described?.mandatory === 'boolean' ? !described.mandatory : undefined
  const effort = graded.find((level) => level === described?.default_effort)
  const wanted = switchable === true && described?.default_enabled === false ? 'off' : effort
  return { thinks: true, graded, ...(switchable === undefined ? {} : { switchable }), ...(wanted === undefined ? {} : { default: wanted }) }
}
