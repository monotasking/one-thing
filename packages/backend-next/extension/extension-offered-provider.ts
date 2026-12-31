import type { ModelEvent, ModelRequestOnWire, OfferedModel, OfferedProvider } from '@onething/contract/extension-models'
import { API_KEY_PLACEHOLDER, AnthropicMessagesProvider, GeminiProvider, NO_THINKING, OpenAIChatProvider, OpenAIResponsesProvider, Provider, ProviderHttpError, abortError, type ModelFact, type ModelInfo, type ProviderBilling, type ProviderCapabilities, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult, type ProviderToolCall, type RequestOrigin } from '@onething/backend-next/provider'

const UNTOLD = { contextWindow: 128_000, maxOutputTokens: 8_192, price: { input: 0, output: 0 } } as const

const UNTOLD_ORIGIN: RequestOrigin = { sessionId: null, branchId: null, purpose: '' }

export type AskForAnswer = (request: ModelRequestOnWire, signal: AbortSignal, onEvent: (event: ModelEvent) => void) => Promise<unknown>

export type HoldOpen = () => Promise<() => void>

const holdNothing: HoldOpen = () => Promise.resolve(() => undefined)

interface Offered {
  readonly id: string
  readonly name: string
  readonly capabilities: ProviderCapabilities
  readonly billing: ProviderBilling
  readonly models: readonly ModelInfo[]
}

export function providerFrom(offered: OfferedProvider, key: string, baseUrlOverride: string | null, ask: AskForAnswer, hold: HoldOpen = holdNothing): Provider {
  const facts = factsOf(offered)
  const apiKey = offered.needsKey ? key : API_KEY_PLACEHOLDER
  if (offered.baseUrl === undefined) return new AnsweringProvider(facts, offered.needsKey ? key : '', offered.needsKey, ask, hold)
  const address = { baseUrl: offered.baseUrl, baseUrlOverride, apiKey }
  const headers = offered.headers === undefined ? {} : { defaultHeaders: offered.headers }
  switch (offered.format) {
    case 'anthropic-messages': return new OfferedMessagesProvider(facts, address)
    case 'gemini-generate-content': return new OfferedGeminiProvider(facts, address)
    case 'openai-responses': return new OfferedResponsesProvider(facts, { ...address, ...headers })
    default: return new OfferedChatProvider(facts, { ...address, ...headers })
  }
}

function factsOf({ id, name, models }: OfferedProvider): Offered {
  return {
    id,
    name,
    capabilities: { tools: true, reasoning: models.some(({ thinking }) => thinking?.levels.some((level) => level !== 'off') === true), imageOutput: false },
    billing: models.length > 0 && models.every(({ price }) => price !== undefined) ? 'metered' : 'unpriced',
    models: models.map(modelOf),
  }
}

function modelOf(model: OfferedModel): ModelInfo {
  const estimated: ModelFact[] = [
    ...(model.contextWindow === undefined ? ['contextWindow' as const] : []),
    ...(model.maxOutputTokens === undefined ? ['maxOutputTokens' as const] : []),
    ...(model.price === undefined ? ['price' as const] : []),
  ]
  return {
    id: model.id,
    contextWindow: model.contextWindow ?? UNTOLD.contextWindow,
    maxOutputTokens: model.maxOutputTokens ?? UNTOLD.maxOutputTokens,
    pricePerMillionTokens: model.price ?? UNTOLD.price,
    thinking: model.thinking ?? NO_THINKING,
    inputs: { image: model.images === true, document: model.documents === true },
    ...(model.tools === undefined ? {} : { tools: model.tools }),
    ...(estimated.length === 0 ? {} : { estimated }),
  }
}

class OfferedChatProvider extends OpenAIChatProvider {
  readonly id: string
  override readonly capabilities: ProviderCapabilities
  override readonly billing: ProviderBilling

  constructor(private readonly offered: Offered, options: ConstructorParameters<typeof OpenAIChatProvider>[0]) {
    super(options)
    this.id = offered.id
    this.capabilities = offered.capabilities
    this.billing = offered.billing
  }

  catalog(): readonly ModelInfo[] {
    return this.offered.models
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return super.reasoningDelta(delta) ?? (typeof delta.reasoning === 'string' ? delta.reasoning : null)
  }
}

class OfferedResponsesProvider extends OpenAIResponsesProvider {
  readonly id: string
  override readonly capabilities: ProviderCapabilities
  override readonly billing: ProviderBilling

  constructor(private readonly offered: Offered, options: ConstructorParameters<typeof OpenAIResponsesProvider>[0]) {
    super(options)
    this.id = offered.id
    this.capabilities = offered.capabilities
    this.billing = offered.billing
  }

  catalog(): readonly ModelInfo[] {
    return this.offered.models
  }
}

class OfferedMessagesProvider extends AnthropicMessagesProvider {
  readonly id: string
  override readonly capabilities: ProviderCapabilities
  override readonly billing: ProviderBilling

  constructor(private readonly offered: Offered, options: ConstructorParameters<typeof AnthropicMessagesProvider>[0]) {
    super(options)
    this.id = offered.id
    this.capabilities = offered.capabilities
    this.billing = offered.billing
  }

  catalog(): readonly ModelInfo[] {
    return this.offered.models
  }
}

class OfferedGeminiProvider extends GeminiProvider {
  readonly id: string
  override readonly capabilities: ProviderCapabilities
  override readonly billing: ProviderBilling

  constructor(private readonly offered: Offered, options: ConstructorParameters<typeof GeminiProvider>[0]) {
    super(options)
    this.id = offered.id
    this.capabilities = offered.capabilities
    this.billing = offered.billing
  }

  catalog(): readonly ModelInfo[] {
    return this.offered.models
  }
}

class AnsweringProvider extends Provider {
  readonly id: string
  readonly capabilities: ProviderCapabilities
  override readonly billing: ProviderBilling

  constructor(private readonly offered: Offered, private readonly apiKey: string, private readonly needsKey: boolean, private readonly ask: AskForAnswer, private readonly hold: HoldOpen) {
    super()
    this.id = offered.id
    this.capabilities = offered.capabilities
    this.billing = offered.billing
  }

  catalog(): readonly ModelInfo[] {
    return this.offered.models
  }

  override keyMissing(): boolean {
    return this.needsKey && this.apiKey === ''
  }

  override async open(signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) throw abortError()
    const held = this.hold()
    const leaving: { stop: () => void } = { stop: () => undefined }
    const left = new Promise<never>((_, reject) => { leaving.stop = () => { reject(abortError()) } })
    signal.addEventListener('abort', leaving.stop, { once: true })
    try {
      return await Promise.race([held, left])
    } catch (err) {
      void held.then((release) => { release() }, () => undefined)
      throw err
    } finally {
      signal.removeEventListener('abort', leaving.stop)
    }
  }

  async streamTurn({ modelId, system, messages, tools, params, signal, origin = UNTOLD_ORIGIN }: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    if (this.keyMissing()) throw new ProviderHttpError(this.id, 401, '没有配置这家服务商的 API 钥匙')
    if (signal.aborted) throw abortError()
    const answer = new AnswerParts(sink, this.offered.name)
    const leaving: { stop: () => void } = { stop: () => undefined }
    const left = new Promise<never>((_, reject) => { leaving.stop = () => { reject(abortError()) } })
    signal.addEventListener('abort', leaving.stop, { once: true })
    try {
      await Promise.race([this.ask({ modelId, system, messages, tools, params, apiKey: this.apiKey, ...origin }, signal, (event) => { answer.take(event) }), left])
    } catch (err) {
      const { status } = err as { status?: unknown }
      throw typeof status === 'number' ? new ProviderHttpError(this.id, status, (err as Error).message) : err
    } finally {
      signal.removeEventListener('abort', leaving.stop)
    }
    return answer.finish()
  }
}

class AnswerParts {
  private readonly toolCalls: ProviderToolCall[] = []
  private open: { readonly kind: 'text' | 'reasoning'; text: string } | null = null
  private index = 0
  private ended: Extract<ModelEvent, { type: 'end' }> | null = null

  constructor(private readonly sink: ProviderSink, private readonly providerName: string) {}

  take(event: ModelEvent): void {
    if (this.ended !== null) return
    if (event.type === 'end') this.ended = event
    else if (event.type === 'toolCall') this.takeCall(event)
    else if (event.type === 'toolRan') this.takeRan(event)
    else this.takeText(event.type === 'text' ? 'text' : 'reasoning', event.text)
  }

  finish(): ProviderStreamResult {
    this.closeText()
    const said = this.ended?.finish ?? 'stop'
    return {
      finish: this.toolCalls.length > 0 && said === 'stop' ? 'tool_calls' : said,
      usage: this.ended?.usage ?? { inputTokens: 0, outputTokens: 0 },
      toolCalls: this.toolCalls,
    }
  }

  private takeText(kind: 'text' | 'reasoning', text: string): void {
    if (text === '') return
    if (this.open?.kind !== kind) {
      this.closeText()
      this.open = { kind, text: '' }
      this.sink.partStart(this.index, kind)
    }
    this.open.text += text
    this.sink.chunk(this.index, text)
  }

  private takeCall({ id, name, args }: Extract<ModelEvent, { type: 'toolCall' }>): void {
    this.closeText()
    const text = JSON.stringify(args)
    this.sink.partStart(this.index, 'tool_input', { id, name })
    this.sink.chunk(this.index, text)
    this.sink.partEnd(this.index, text)
    this.index += 1
    this.toolCalls.push({ id, name, args })
  }

  private takeRan({ name, args, result, ok }: Extract<ModelEvent, { type: 'toolRan' }>): void {
    this.closeText()
    this.sink.toolRan?.({ name, args, result, ok, by: this.providerName })
  }

  private closeText(): void {
    if (this.open === null) return
    this.sink.partEnd(this.index, this.open.text)
    this.open = null
    this.index += 1
  }
}
