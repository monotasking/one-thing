import { createHash, randomUUID } from 'node:crypto'
import { Ollama, type ChatRequest, type ChatResponse, type Message, type ShowResponse } from 'ollama/browser'
import { THINKING_LEVELS, type ModelMessage, type ThinkingLevel } from '@onething/contract/stages'
import { Provider, ProviderHttpError, isThinkingEffort, positiveNumber, type ListedModel, type ListedThinking, type ModelInfo, type ProviderCapabilities, type ProviderEndpoint, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult, type ProviderToolCall } from '@onething/backend-next/extension'

export type OllamaPlace = 'local' | 'cloud'

export const OLLAMA_BASE_URLS: Readonly<Record<OllamaPlace, string>> = { local: 'http://127.0.0.1:11434', cloud: 'https://ollama.com' }
export const OLLAMA_LOCAL_CONTEXT = 65_536

const PROVIDER_IDS: Readonly<Record<OllamaPlace, string>> = { local: 'ollama', cloud: 'ollama-cloud' }

const CLOUD_MODELS: readonly ModelInfo[] = [
  { id: 'kimi-k3.1-pro', contextWindow: 1_048_576, maxOutputTokens: 1_048_576, pricePerMillionTokens: { input: 2, output: 10, cacheRead: 0.2 }, thinking: { levels: ['off', 'low', 'medium', 'high', 'max'], default: 'high' }, inputs: { image: true, document: false } },
  { id: 'glm-5.4', contextWindow: 1_048_576, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 1.4, output: 4.4, cacheRead: 0.26 }, thinking: { levels: ['low', 'high', 'max'], default: 'high' }, inputs: { image: true, document: false } },
  { id: 'deepseek-v4.1-flash', contextWindow: 1_048_576, maxOutputTokens: 384_000, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.003 }, thinking: { levels: ['off', 'low', 'high', 'max'], default: 'high' }, inputs: { image: true, document: false } },
  { id: 'gpt-oss:120b', contextWindow: 131_072, maxOutputTokens: 131_072, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.014 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: false, document: false } },
]

export class OllamaProvider extends Provider {
  readonly id: string
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly modelsDevProvider: string | null
  override readonly modelsInstalledByUser: boolean

  constructor(private readonly place: OllamaPlace, private readonly apiKey: string, private readonly fetchImpl?: typeof fetch, private readonly baseUrlOverride: string | null = null) {
    super()
    this.id = PROVIDER_IDS[place]
    this.modelsInstalledByUser = place === 'local'
    this.modelsDevProvider = place === 'cloud' ? 'ollama-cloud' : null
  }

  override get endpoint(): ProviderEndpoint {
    const official = OLLAMA_BASE_URLS[this.place]
    return { official, current: this.baseUrlOverride ?? official }
  }

  override keyMissing(): boolean {
    return this.place === 'cloud' && this.apiKey === ''
  }

  override listingKey(): string {
    return createHash('sha256').update(`${this.endpoint.current}\n${this.apiKey}`).digest('hex').slice(0, 16)
  }

  catalog(): readonly ModelInfo[] {
    return this.place === 'cloud' ? CLOUD_MODELS : []
  }

  override async listModels(signal: AbortSignal): Promise<readonly ListedModel[]> {
    return this.talk(signal, async (client) => {
      const { models } = await client.list()
      if (this.place === 'cloud') return models.map(({ name }) => ({ id: name }))
      const listed = await Promise.all(models.map(async ({ name }) => localModelOf(name, await client.show({ model: name }))))
      return listed.filter((model) => model !== null)
    })
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    return this.talk(request.signal, async (client) => readStream(await client.chat(this.encode(request) as unknown as ChatRequest & { stream: true }), sink))
  }

  encode(request: ProviderStreamRequest): Record<string, unknown> {
    const { temperature, maxTokens, extra } = request.params
    const contextWindow = this.place === 'local' ? this.model(request.modelId)?.contextWindow : undefined
    const lastUser = request.messages.reduce((last, message, index) => (message.role === 'user' ? index : last), -1)
    return {
      model: request.modelId,
      messages: [...(request.system.length === 0 ? [] : [{ role: 'system', content: request.system }]), ...request.messages.flatMap((message, index) => encodeMessage(message, index > lastUser))],
      stream: true,
      ...(request.tools.length === 0 ? {} : { tools: request.tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } })) }),
      options: {
        ...(contextWindow === undefined ? {} : { num_ctx: contextWindow }),
        ...(temperature === undefined ? {} : { temperature }),
        ...(maxTokens === undefined ? {} : { num_predict: maxTokens }),
      },
      ...this.thinkingFor(request),
      ...extra,
    }
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    return { think: isThinkingEffort(level) ? level : level === 'on' }
  }

  private async talk<T>(signal: AbortSignal, work: (client: Ollama) => Promise<T>): Promise<T> {
    if (this.keyMissing()) throw new ProviderHttpError(this.id, 401, '没有配置这家服务商的 API 钥匙')
    const cancellable: typeof fetch = (input, init) => (this.fetchImpl ?? fetch)(input, { ...init, signal })
    const client = new Ollama({ host: this.endpoint.current, fetch: cancellable, ...(this.apiKey === '' ? {} : { headers: { authorization: `Bearer ${this.apiKey}` } }) })
    try {
      const answer = await work(client)
      if (signal.aborted) throw abortError()
      return answer
    } catch (err) {
      if (signal.aborted) throw abortError()
      const status = (err as { readonly status_code?: unknown } | null)?.status_code
      if (typeof status === 'number') throw new ProviderHttpError(this.id, status, (err as Error).message)
      if (err instanceof TypeError && this.place === 'local') throw new ProviderHttpError(this.id, 0, `连不上 ${this.endpoint.current},Ollama 没在运行`)
      throw err
    }
  }
}

function abortError(): Error {
  return Object.assign(new Error('aborted'), { name: 'AbortError' })
}

type DescribedModel = ShowResponse & { readonly thinking?: { readonly values?: readonly unknown[]; readonly default?: unknown } }

function localModelOf(id: string, shown: DescribedModel): ListedModel | null {
  const { capabilities, thinking } = shown
  if (!capabilities.includes('completion')) return null
  const facts = new Map(Object.entries(shown.model_info))
  const longest = positiveNumber(facts.get(`${String(facts.get('general.architecture'))}.context_length`)) ?? OLLAMA_LOCAL_CONTEXT
  const chosen = positiveNumber(/^num_ctx\s+(\d+)/m.exec(shown.parameters ?? '')?.[1])
  const contextWindow = chosen ?? Math.min(longest, OLLAMA_LOCAL_CONTEXT)
  return { id, contextWindow, maxOutputTokens: contextWindow, pricePerMillionTokens: { input: 0, output: 0 }, inputs: { image: capabilities.includes('vision'), document: false }, thinking: listedThinkingOf(capabilities.includes('thinking'), thinking) }
}

function listedThinkingOf(thinks: boolean, described: DescribedModel['thinking']): ListedThinking {
  if (!thinks) return { thinks: false }
  const values = described?.values
  if (values === undefined) return { thinks: true, switchable: true, default: 'on' }
  const graded = THINKING_LEVELS.filter(isThinkingEffort).filter((level) => values.includes(level))
  const wanted = described?.default === false ? 'off' : described?.default === true ? 'on' : graded.find((level) => level === described?.default)
  return { thinks: true, switchable: values.includes(false), ...(graded.length === 0 ? {} : { graded }), ...(wanted === undefined ? {} : { default: wanted }) }
}

type EncodedMessage = Message & { readonly tool_call_id?: string }

function encodeMessage(message: ModelMessage, withReasoning: boolean): EncodedMessage[] {
  const out: EncodedMessage[] = []
  const names = new Map<string, string>()
  const blank = (): Message => ({ role: message.role, content: '' })
  let pending: Message | null = null
  const flush = (): void => {
    if (pending !== null) out.push(pending)
    pending = null
  }
  for (const part of message.content) {
    if (part.kind === 'tool_result') {
      flush()
      out.push({ role: 'tool', content: part.content, tool_name: names.get(part.toolUseId) ?? '', tool_call_id: part.toolUseId })
      const images = (part.media ?? []).filter((media) => media.kind === 'image').map((media) => media.data)
      if (images.length > 0) out.push({ role: 'user', content: '上面工具结果里的图片', images })
      continue
    }
    if (part.kind === 'reasoning' && !withReasoning) continue
    const current: Message = pending ??= blank()
    if (part.kind === 'text') current.content += part.text
    else if (part.kind === 'reasoning') current.thinking = (current.thinking ?? '') + part.text
    else if (part.kind === 'image') current.images = [...(current.images as string[] | undefined ?? []), part.data]
    else if (part.kind === 'tool_use') {
      names.set(part.id, part.name)
      const call = { id: part.id, function: { name: part.name, arguments: (part.input ?? {}) as Record<string, unknown> } }
      current.tool_calls = [...(current.tool_calls ?? []), call]
    }
  }
  flush()
  return out
}

async function readStream(stream: AsyncIterable<ChatResponse>, sink: ProviderSink): Promise<ProviderStreamResult> {
  const toolCalls: ProviderToolCall[] = []
  let nextPartIndex = 0
  let open: { readonly index: number; readonly kind: 'text' | 'reasoning'; text: string } | null = null
  const close = (): void => {
    if (open !== null) sink.partEnd(open.index, open.text)
    open = null
  }
  const append = (kind: 'text' | 'reasoning', text: string | undefined): void => {
    if (text === undefined || text.length === 0) return
    if (open?.kind !== kind) {
      close()
      open = { index: nextPartIndex++, kind, text: '' }
      sink.partStart(open.index, kind)
    }
    open!.text += text
    sink.chunk(open!.index, text)
  }
  let last: ChatResponse | null = null
  for await (const chunk of stream) {
    last = chunk
    append('reasoning', chunk.message.thinking)
    append('text', chunk.message.content)
    for (const call of chunk.message.tool_calls ?? []) {
      close()
      const { name, arguments: args } = call.function
      const id = (call as { readonly id?: string }).id ?? randomUUID()
      const index = nextPartIndex++
      const text = JSON.stringify(args)
      sink.partStart(index, 'tool_input', { id, name })
      sink.chunk(index, text)
      sink.partEnd(index, text)
      toolCalls.push({ id, name, args })
    }
  }
  close()
  const finish = toolCalls.length > 0 ? 'tool_calls' : last?.done_reason === 'length' ? 'length' : 'stop'
  return { finish, usage: { inputTokens: last?.prompt_eval_count ?? 0, outputTokens: last?.eval_count ?? 0 }, toolCalls }
}
