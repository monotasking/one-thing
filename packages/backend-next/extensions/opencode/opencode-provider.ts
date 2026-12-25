import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { THINKING_LEVELS, type ModelThinking, type ThinkingLevel } from '@onething/contract/stages'
import { AnthropicMessagesProvider, GeminiProvider, OpenAIChatProvider, OpenAIResponsesProvider, isThinkingEffort, positiveNumber, type ListedModel, type ListedThinking, type ModelInfo, type Provider, type ProviderCapabilities, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult, type ReasoningReplay } from '@onething/backend-next/extension'

export type OpencodeEndpoint = 'zen' | 'go'

export const OPENCODE_BASE_URLS: Readonly<Record<OpencodeEndpoint, string>> = { zen: 'https://opencode.ai/inference', go: 'https://opencode.ai/inference/go' }
const OPENCODE_MODELS_DEV: Readonly<Record<OpencodeEndpoint, string>> = { zen: 'opencode', go: 'opencode-go' }

const OPENAI_NATIVE = /^(gpt|grok|muse|subq)-/
const ANTHROPIC_NATIVE = /^claude-(?!(opus|sonnet|haiku)-4(-[0-5])?(-\d{8})?$|3-)/
const GOOGLE_NATIVE = /^gemini-/
const FREE_TIER = /-free$/
const CLAUDE = /^claude-/
const CLAUDE_CAN_STOP_THINKING = /^claude-(sonnet-5-5|haiku-5-5|(opus|sonnet)-5|(opus|sonnet|haiku)-4-\d)(-\d{8})?$/
const CLAUDE_OFF_BETWEEN_TOOLS = /^claude-sonnet-5-5/

const TO_XHIGH: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh'], default: 'medium' }
const TO_MAX: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' }
const LOW_HIGH_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'high' }
const TO_HIGH: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'high' }
const IMAGE_AND_PDF = { image: true, document: true } as const
const IMAGE_INPUT = { image: true, document: false } as const
const TEXT_INPUT = { image: false, document: false } as const

const OPENCODE_MODELS: Readonly<Record<OpencodeEndpoint, readonly ModelInfo[]>> = {
  zen: [
    { id: 'claude-opus-5-6', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }, thinking: TO_MAX, inputs: IMAGE_AND_PDF },
    { id: 'claude-sonnet-5-6', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }, thinking: TO_MAX, inputs: IMAGE_AND_PDF },
    { id: 'gpt-6.3-astra', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 8, output: 40, cacheRead: 0.4, longContext: [{ aboveInputTokens: 272_000, input: 16, output: 60, cacheRead: 0.8 }] }, thinking: TO_MAX, inputs: IMAGE_AND_PDF },
    { id: 'gemini-4-argon', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 4, output: 20, cacheRead: 0.2 }, thinking: TO_HIGH, inputs: IMAGE_AND_PDF },
    { id: 'grok-4.7', contextWindow: 500_000, maxOutputTokens: 500_000, pricePerMillionTokens: { input: 2, output: 6, cacheRead: 0.5 }, thinking: TO_XHIGH, inputs: IMAGE_INPUT },
    { id: 'kimi-k3.1-pro', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.2 }, thinking: LOW_HIGH_MAX, inputs: IMAGE_INPUT },
    { id: 'glm-5.3', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.56, output: 1.76, cacheRead: 0.104 }, thinking: LOW_HIGH_MAX, inputs: TEXT_INPUT },
  ],
  go: [
    { id: 'kimi-k3.1-pro', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.2 }, thinking: LOW_HIGH_MAX, inputs: IMAGE_INPUT },
    { id: 'glm-5.3', contextWindow: 1_000_000, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.4, output: 4.4, cacheRead: 0.26 }, thinking: LOW_HIGH_MAX, inputs: TEXT_INPUT },
    { id: 'minimax-m4', contextWindow: 1_000_000, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.8, output: 3.1, cacheRead: 0.05 }, thinking: TO_MAX, inputs: IMAGE_INPUT },
    { id: 'deepseek-v4.1-flash', contextWindow: 1_000_000, maxOutputTokens: 384_000, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.003 }, thinking: LOW_HIGH_MAX, inputs: IMAGE_INPUT },
    { id: 'grok-4.7', contextWindow: 500_000, maxOutputTokens: 500_000, pricePerMillionTokens: { input: 2, output: 6, cacheRead: 0.5 }, thinking: TO_XHIGH, inputs: IMAGE_INPUT },
  ],
}

const EPHEMERAL_CACHE = { type: 'ephemeral' } as const

class OpencodeResponses extends OpenAIResponsesProvider {
  readonly id = 'opencode'
  catalog(): readonly ModelInfo[] {
    return []
  }
}

class OpencodeMessages extends AnthropicMessagesProvider {
  readonly id = 'opencode'
  catalog(): readonly ModelInfo[] {
    return []
  }

  protected override requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    return { ...super.requestBody(request), cache_control: EPHEMERAL_CACHE, ...(request.system.length === 0 ? {} : { system: [{ type: 'text', text: request.system, cache_control: EPHEMERAL_CACHE }] }) }
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    return level === 'off' && CLAUDE_OFF_BETWEEN_TOOLS.test(modelId) ? { thinking: { type: 'between_tools' } } : super.thinkingBody(level, modelId)
  }
}

class OpencodeGemini extends GeminiProvider {
  readonly id = 'opencode'
  catalog(): readonly ModelInfo[] {
    return []
  }
}

export class OpencodeProvider extends OpenAIChatProvider {
  readonly id = 'opencode'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly modelsDevProvider: string
  private readonly session: AsyncLocalStorage<string>
  private readonly natives: readonly { readonly id: RegExp; readonly provider: Provider }[]

  constructor(apiKey: string, private readonly plan: OpencodeEndpoint, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    const session = new AsyncLocalStorage<string>()
    const identified: typeof fetch = (input, init) => {
      const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
      headers.set('user-agent', 'onething')
      const current = session.getStore()
      if (current !== undefined) headers.set('x-opencode-session', current)
      return (fetchImpl ?? fetch)(input, { ...init, headers })
    }
    const root = OPENCODE_BASE_URLS[plan]
    super({ baseUrl: `${root}/openai/v1`, baseUrlOverride, apiKey, fetch: identified })
    this.session = session
    this.modelsDevProvider = OPENCODE_MODELS_DEV[plan]
    this.natives = baseUrlOverride !== null ? [] : [
      { id: OPENAI_NATIVE, provider: new OpencodeResponses({ baseUrl: `${root}/openai/v1`, apiKey, fetch: identified }) },
      { id: ANTHROPIC_NATIVE, provider: new OpencodeMessages({ baseUrl: `${root}/anthropic`, apiKey, fetch: identified }) },
      { id: GOOGLE_NATIVE, provider: new OpencodeGemini({ baseUrl: `${root}/google/`, apiKey, fetch: identified }) },
    ]
    for (const { provider } of this.natives) provider.adoptModelList(this.catalog())
  }

  catalog(): readonly ModelInfo[] {
    return OPENCODE_MODELS[this.plan]
  }

  override adoptModelList(models: readonly ModelInfo[] | null): boolean {
    const adopted = super.adoptModelList(models)
    for (const { provider } of this.natives) provider.adoptModelList(this.models())
    return adopted
  }

  override streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    const native = this.natives.find(({ id }) => id.test(request.modelId))?.provider
    return this.session.run(sessionKeyOf(request), () => (native === undefined ? super.streamTurn(request, sink) : native.streamTurn(request, sink)))
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    return level === 'off' && CLAUDE.test(modelId) ? {} : super.thinkingBody(level, modelId)
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const { id, type, limit, modalities, capabilities, cost } = raw as unknown as OpencodeListedModel
    if (typeof id !== 'string' || type !== 'chat' || FREE_TIER.test(id) || (this.plan === 'zen' && costsNothing(cost))) return null
    const contextWindow = positiveNumber(limit?.context)
    const maxOutputTokens = positiveNumber(limit?.output)
    const inputs = modalities?.input
    return {
      id,
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
      ...(inputs === undefined ? {} : { inputs: { image: inputs.some((input) => input.startsWith('image/')), document: inputs.includes('application/pdf') } }),
      ...(capabilities?.reasoning === undefined ? {} : { thinking: listedThinkingOf(id, capabilities.reasoning) }),
    }
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'all'
  }
}

interface OpencodeListedReasoning {
  readonly supported?: boolean
  readonly toggle?: boolean
  readonly effort?: readonly string[]
  readonly default?: { readonly value?: string }
}

interface OpencodeListedModel {
  readonly id?: string
  readonly type?: string
  readonly limit?: { readonly context?: number; readonly output?: number }
  readonly modalities?: { readonly input?: readonly string[] }
  readonly capabilities?: { readonly reasoning?: OpencodeListedReasoning }
  readonly cost?: { readonly text?: { readonly input?: { readonly price?: number }; readonly output?: { readonly price?: number } } }
}

function costsNothing(cost: OpencodeListedModel['cost']): boolean {
  return cost?.text?.input?.price === 0 && cost.text.output?.price === 0
}

function listedThinkingOf(id: string, reasoning: OpencodeListedReasoning): ListedThinking {
  if (reasoning.supported !== true) return { thinks: false }
  const graded = THINKING_LEVELS.filter(isThinkingEffort).filter((level) => reasoning.effort?.includes(level) === true)
  const switchable = reasoning.toggle === true || reasoning.effort?.includes('none') === true || CLAUDE_CAN_STOP_THINKING.test(id)
  const wanted = graded.find((level) => level === reasoning.default?.value)
  return { thinks: true, ...(graded.length === 0 ? {} : { graded }), ...(switchable ? { switchable: true } : {}), ...(wanted === undefined ? {} : { default: wanted }) }
}

function sessionKeyOf(request: ProviderStreamRequest): string {
  return createHash('sha256').update(request.messages[0]?.id ?? '').digest('hex').slice(0, 32)
}
