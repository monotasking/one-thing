import OpenAI from 'openai'
import type { Usage } from '@onething/contract/session-records'
import type { ModelContentPart, ModelMedia, ModelMessage, ThinkingLevel } from '@onething/contract/stages'
import { Provider, ProviderHttpError, abortError, apiKeyForRequest, clientApiKey, endpointOf, listingFailure, listingKeyOf, noteRejectedApiKey, type ApiKeySource, type ListedModel, type ProviderCapabilities, type ProviderEndpoint, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult } from './provider-base.js'
import { ToolCallAssembler, type OpenAIToolCallDelta } from './provider-openai-chunk.js'

export type ReasoningReplay = 'none' | 'turn' | 'all'

export interface OpenAIChatProviderOptions {
  readonly baseUrl: string
  readonly baseUrlOverride?: string | null
  readonly apiKey: string | ApiKeySource
  readonly fetch?: typeof fetch
  readonly maxRetries?: number
  readonly defaultHeaders?: Readonly<Record<string, string>>
}

type ChunkDelta = OpenAI.ChatCompletionChunk.Choice.Delta

export abstract class OpenAIChatProvider extends Provider {
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: false, imageOutput: false }
  private readonly client: OpenAI

  constructor(protected readonly options: OpenAIChatProviderOptions) {
    super()
    this.client = new OpenAI({ apiKey: clientApiKey(options.apiKey), baseURL: this.endpoint.current, ...(options.fetch === undefined ? {} : { fetch: options.fetch }), ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }), ...(options.defaultHeaders === undefined ? {} : { defaultHeaders: options.defaultHeaders }) })
  }

  override get endpoint(): ProviderEndpoint {
    return endpointOf(this.options.baseUrl, this.options.baseUrlOverride)
  }

  override keyMissing(): boolean {
    return this.options.apiKey === ''
  }

  override listingKey(): string {
    return listingKeyOf(this.endpoint, this.options.apiKey)
  }

  override async listModels(signal: AbortSignal): Promise<readonly ListedModel[]> {
    const apiKey = await apiKeyForRequest(this.id, this.options.apiKey)
    return this.listedModelsOf(await listOpenAIModels(this.client, this.id, apiKey, signal))
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    const apiKey = await apiKeyForRequest(this.id, this.options.apiKey)
    try {
      const stream = await this.client.chat.completions.create(this.requestBody(request) as unknown as OpenAI.ChatCompletionCreateParamsStreaming, { signal: request.signal, headers: { authorization: `Bearer ${apiKey}` } })
      return await this.readStream(stream, sink, request.signal)
    } catch (err) {
      throw this.translate(err)
    }
  }

  protected requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const messages: unknown[] = []
    if (request.system.length > 0) messages.push({ role: 'system', content: request.system })
    const lastUser = request.messages.reduce((last, message, index) => (message.role === 'user' ? index : last), -1)
    const replay = this.reasoningReplay(request.modelId)
    request.messages.forEach((message, index) => messages.push(...this.encodeMessage(message, { reasoning: replay === 'all' || (replay === 'turn' && index > lastUser) })))
    const body: Record<string, unknown> = { model: request.modelId, messages, stream: true, stream_options: { include_usage: true } }
    if (request.tools.length > 0) body.tools = request.tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } }))
    if (request.params.temperature !== undefined) body.temperature = request.params.temperature
    if (request.params.maxTokens !== undefined) body.max_tokens = request.params.maxTokens
    Object.assign(body, this.thinkingFor(request))
    Object.assign(body, request.params.extra ?? {})
    return body
  }

  protected override thinkingBody(level: ThinkingLevel, _modelId?: string): Record<string, unknown> {
    if (level === 'on') return {}
    return { reasoning_effort: level === 'off' ? 'none' : level }
  }

  protected reasoningReplay(_modelId: string): ReasoningReplay {
    return 'none'
  }

  protected reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.reasoning_content === 'string' ? delta.reasoning_content : null
  }

  protected textDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.content === 'string' ? delta.content : null
  }

  encode(request: ProviderStreamRequest): Record<string, unknown> {
    return this.requestBody(request)
  }

  protected encodeMessage(message: ModelMessage, options: { readonly reasoning: boolean } = { reasoning: false }): unknown[] {
    if (message.role === 'system') return [{ role: 'system', content: joinedText(message.content) }]
    if (message.role === 'user') return [{ role: 'user', content: userContent(message.content) }]
    const out: unknown[] = []
    let pendingText = ''
    let pendingReasoning = ''
    let pendingCalls: unknown[] = []
    let toolMedia: ModelMedia[] = []
    const showToolMedia = (): void => {
      if (toolMedia.length === 0) return
      out.push({ role: 'user', content: [{ type: 'text', text: `上面工具结果里的文件:${toolMedia.map(({ name }) => name).join('、')}` }, ...toolMedia.flatMap(userBlock)] })
      toolMedia = []
    }
    const flush = (): void => {
      if (pendingText.length === 0 && pendingCalls.length === 0 && pendingReasoning.length === 0) return
      showToolMedia()
      const assistant: Record<string, unknown> = { role: 'assistant', content: pendingText.length > 0 ? pendingText : null }
      if (pendingReasoning.length > 0) assistant.reasoning_content = pendingReasoning
      if (pendingCalls.length > 0) assistant.tool_calls = pendingCalls
      out.push(assistant)
      pendingText = ''
      pendingReasoning = ''
      pendingCalls = []
    }
    for (const part of message.content) {
      if (part.kind === 'text') pendingText += part.text
      else if (part.kind === 'reasoning' && options.reasoning) pendingReasoning += part.text
      else if (part.kind === 'tool_use') pendingCalls.push({ id: part.id, type: 'function', function: { name: part.name, arguments: JSON.stringify(part.input ?? {}) } })
      else if (part.kind === 'tool_result') {
        flush()
        out.push({ role: 'tool', tool_call_id: part.toolUseId, content: part.content })
        toolMedia.push(...(part.media ?? []))
      }
    }
    flush()
    showToolMedia()
    return out
  }

  protected parseUsage(raw: Record<string, unknown> | null | undefined): Usage {
    const usage: { -readonly [K in keyof Usage]: Usage[K] } = {
      inputTokens: Number(raw?.prompt_tokens ?? 0),
      outputTokens: Number(raw?.completion_tokens ?? 0),
    }
    const details = raw?.prompt_tokens_details as { cached_tokens?: number; cache_write_tokens?: number } | undefined
    if (details?.cached_tokens !== undefined) usage.cachedInputTokens = Number(details.cached_tokens)
    if (details?.cache_write_tokens !== undefined) usage.cacheWriteInputTokens = Number(details.cache_write_tokens)
    const completion = raw?.completion_tokens_details as { reasoning_tokens?: number } | undefined
    if (completion?.reasoning_tokens !== undefined) usage.reasoningTokens = Number(completion.reasoning_tokens)
    return usage
  }

  private translate(err: unknown): unknown {
    if (err instanceof OpenAI.APIUserAbortError) return abortError()
    if (err instanceof OpenAI.APIError) {
      noteRejectedApiKey(this.options.apiKey, err.status)
      return new ProviderHttpError(this.id, err.status ?? 0, err.message, err.code ?? err.type ?? null)
    }
    return err
  }

  private async readStream(stream: AsyncIterable<OpenAI.ChatCompletionChunk>, sink: ProviderSink, signal: AbortSignal): Promise<ProviderStreamResult> {
    const tools = new ToolCallAssembler()
    let usage: Usage = { inputTokens: 0, outputTokens: 0 }
    let finish: ProviderStreamResult['finish'] = 'stop'
    let nextPartIndex = 0
    let open: { index: number; kind: 'text' | 'reasoning'; text: string } | null = null
    const closeOpen = (): void => {
      if (open === null) return
      sink.partEnd(open.index, open.text)
      open = null
    }
    const append = (kind: 'text' | 'reasoning', text: string): void => {
      if (text.length === 0) return
      if (open !== null && open.kind !== kind) closeOpen()
      if (open === null) {
        open = { index: nextPartIndex++, kind, text: '' }
        sink.partStart(open.index, kind)
      }
      open.text += text
      sink.chunk(open.index, text)
    }
    const toolInputs = new Map<number, { partIndex: number; text: string }>()
    const appendToolInput = (deltas: readonly OpenAIToolCallDelta[]): void => {
      for (const delta of deltas) {
        let part = toolInputs.get(delta.index)
        if (part === undefined) {
          closeOpen()
          part = { partIndex: nextPartIndex++, text: '' }
          toolInputs.set(delta.index, part)
          sink.partStart(part.partIndex, 'tool_input', { id: delta.id ?? '', name: delta.function?.name ?? '' })
        }
        const fragment = delta.function?.arguments ?? ''
        if (fragment.length === 0) continue
        part.text += fragment
        sink.chunk(part.partIndex, fragment)
      }
    }
    for await (const chunk of stream) {
      if (chunk.usage) usage = this.parseUsage(chunk.usage as unknown as Record<string, unknown>)
      for (const choice of chunk.choices ?? []) {
        const delta = choice.delta as ChunkDelta | undefined
        const reasoning = delta === undefined ? null : this.reasoningDelta(delta as Readonly<Record<string, unknown>>)
        if (reasoning !== null) append('reasoning', reasoning)
        const text = delta === undefined ? null : this.textDelta(delta as Readonly<Record<string, unknown>>)
        if (text !== null) append('text', text)
        if (delta?.tool_calls) {
          tools.push(delta.tool_calls)
          appendToolInput(delta.tool_calls)
        }
        if (choice.finish_reason === 'length') finish = 'length'
      }
    }
    if (signal.aborted) throw abortError()
    closeOpen()
    for (const part of toolInputs.values()) sink.partEnd(part.partIndex, part.text)
    const toolCalls = tools.finish()
    if (toolCalls.length > 0) finish = 'tool_calls'
    return { finish, usage, toolCalls }
  }
}

function joinedText(parts: readonly ModelContentPart[]): string {
  return parts.map((part) => (part.kind === 'text' ? part.text : '')).join('')
}

function userContent(parts: readonly ModelContentPart[]): string | unknown[] {
  const carriesBytes = parts.some((part) => part.kind === 'image' || part.kind === 'document')
  return carriesBytes ? parts.flatMap(userBlock) : joinedText(parts)
}

function userBlock(part: ModelContentPart): unknown[] {
  if (part.kind === 'text') return part.text.length > 0 ? [{ type: 'text', text: part.text }] : []
  if (part.kind === 'image') return [{ type: 'image_url', image_url: { url: dataUrl(part.mime, part.data) } }]
  if (part.kind === 'document') return [{ type: 'file', file: { filename: part.name, file_data: dataUrl(part.mime, part.data) } }]
  return []
}

function dataUrl(mime: string, base64: string): string {
  return `data:${mime};base64,${base64}`
}

export async function listOpenAIModels(client: OpenAI, providerId: string, apiKey: string, signal: AbortSignal): Promise<unknown[]> {
  const raws: unknown[] = []
  try {
    for await (const model of client.models.list({ signal, maxRetries: 0, headers: { authorization: `Bearer ${apiKey}` } })) raws.push(model)
  } catch (err) {
    throw listingFailure(providerId, err instanceof OpenAI.APIUserAbortError ? abortError() : err)
  }
  return raws
}
