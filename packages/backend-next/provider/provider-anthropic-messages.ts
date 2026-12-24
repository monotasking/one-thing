import Anthropic from '@anthropic-ai/sdk'
import type { Usage } from '@onething/contract/session-records'
import type { ModelContentPart, ModelMessage, ThinkingLevel } from '@onething/contract/stages'
import { API_KEY_PLACEHOLDER, Provider, ProviderHttpError, abortError, endpointOf, listingFailure, listingKeyOf, requireApiKey, type ListedModel, type ProviderCapabilities, type ProviderEndpoint, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult, type ProviderToolCall } from './provider-base.js'

export interface AnthropicMessagesProviderOptions {
  readonly baseUrl: string
  readonly baseUrlOverride?: string | null
  readonly apiKey: string
  readonly fetch?: typeof fetch
  readonly maxRetries?: number
}

export const ANTHROPIC_MAX_TOKENS_WHEN_MODEL_UNKNOWN = 8_192

const SUMMARIZED_ADAPTIVE_THINKING = { type: 'adaptive', display: 'summarized' } as const

interface OpenBlock {
  readonly partIndex: number
  readonly kind: 'text' | 'reasoning' | 'tool_input'
  readonly id: string
  readonly name: string
  text: string
  signature: string | null
}

const USAGE_COUNTS = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'] as const

type AnthropicUsageCounts = Partial<Readonly<Record<(typeof USAGE_COUNTS)[number], number>>>

function usageCountsOf(raw: unknown): AnthropicUsageCounts {
  const reported = (raw ?? {}) as Readonly<Record<string, unknown>>
  return Object.fromEntries(USAGE_COUNTS.flatMap((key) => (typeof reported[key] === 'number' ? [[key, reported[key]]] : [])))
}

type EncodedMessage = { role: 'user' | 'assistant'; content: unknown[] }

export abstract class AnthropicMessagesProvider extends Provider {
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  private readonly client: Anthropic

  constructor(protected readonly options: AnthropicMessagesProviderOptions) {
    super()
    this.client = new Anthropic({ apiKey: options.apiKey.length > 0 ? options.apiKey : API_KEY_PLACEHOLDER, baseURL: this.endpoint.current, ...(options.fetch === undefined ? {} : { fetch: options.fetch }), ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }) })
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
    requireApiKey(this.id, this.options.apiKey)
    const raws: unknown[] = []
    try {
      for await (const model of this.client.models.list({ limit: 1000 }, { signal, maxRetries: 0 })) raws.push(model)
    } catch (err) {
      throw listingFailure(this.id, err instanceof Anthropic.APIUserAbortError ? abortError() : err)
    }
    return this.listedModelsOf(raws)
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    requireApiKey(this.id, this.options.apiKey)
    try {
      const stream = await this.client.messages.create(this.requestBody(request) as unknown as Anthropic.MessageCreateParamsStreaming, { signal: request.signal })
      return await this.readStream(stream, sink, request.signal)
    } catch (err) {
      throw this.translate(err)
    }
  }

  protected requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: request.modelId,
      max_tokens: request.params.maxTokens ?? this.model(request.modelId)?.maxOutputTokens ?? ANTHROPIC_MAX_TOKENS_WHEN_MODEL_UNKNOWN,
      messages: mergeAdjacent(request.messages.flatMap((message) => this.encodeMessage(message))),
      stream: true,
    }
    if (request.system.length > 0) body.system = request.system
    if (request.tools.length > 0) body.tools = request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema }))
    if (request.params.temperature !== undefined) body.temperature = request.params.temperature
    Object.assign(body, this.thinkingFor(request))
    Object.assign(body, request.params.extra ?? {})
    return body
  }

  protected override thinkingBody(level: ThinkingLevel, _modelId: string): Record<string, unknown> {
    if (level === 'off') return { thinking: { type: 'disabled' } }
    if (level === 'on') return this.thinkingShownBody()
    return { thinking: SUMMARIZED_ADAPTIVE_THINKING, output_config: { effort: level } }
  }

  protected override thinkingShownBody(): Record<string, unknown> {
    return { thinking: SUMMARIZED_ADAPTIVE_THINKING }
  }

  encode(request: ProviderStreamRequest): Record<string, unknown> {
    return this.requestBody(request)
  }

  protected encodeMessage(message: ModelMessage): EncodedMessage[] {
    if (message.role !== 'assistant') {
      const blocks = message.role === 'user' ? message.content.flatMap(userBlock) : message.content.flatMap(textBlock)
      return blocks.length === 0 ? [] : [{ role: 'user', content: blocks }]
    }
    const out: EncodedMessage[] = []
    let pending: unknown[] = []
    const flush = (): void => {
      if (pending.length === 0) return
      out.push({ role: 'assistant', content: pending })
      pending = []
    }
    for (const part of message.content) {
      if (part.kind === 'text') { if (part.text.length > 0) pending.push({ type: 'text', text: part.text }) }
      else if (part.kind === 'reasoning') { if (part.signature !== undefined) pending.push({ type: 'thinking', thinking: part.text, signature: part.signature }) }
      else if (part.kind === 'tool_use') pending.push({ type: 'tool_use', id: part.id, name: part.name, input: part.input ?? {} })
      else if (part.kind === 'tool_result') {
        flush()
        out.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: part.toolUseId, content: toolResultContent(part), is_error: part.isError }] })
      }
    }
    flush()
    return out
  }

  protected parseUsage(raw: AnthropicUsageCounts): Usage {
    const { input_tokens: uncached = 0, output_tokens: outputTokens = 0, cache_read_input_tokens: read, cache_creation_input_tokens: written } = raw
    return {
      inputTokens: uncached + (read ?? 0) + (written ?? 0),
      outputTokens,
      ...(read === undefined ? {} : { cachedInputTokens: read }),
      ...(written === undefined ? {} : { cacheWriteInputTokens: written }),
    }
  }

  private translate(err: unknown): unknown {
    if (err instanceof Anthropic.APIUserAbortError) return abortError()
    if (err instanceof Anthropic.APIError) return new ProviderHttpError(this.id, err.status ?? 0, err.message)
    return err
  }

  private async readStream(stream: AsyncIterable<Anthropic.RawMessageStreamEvent>, sink: ProviderSink, signal: AbortSignal): Promise<ProviderStreamResult> {
    let counts: AnthropicUsageCounts = {}
    let finish: ProviderStreamResult['finish'] = 'stop'
    let nextPartIndex = 0
    const open = new Map<number, OpenBlock>()
    const toolCalls: ProviderToolCall[] = []
    for await (const event of stream) {
      if (event.type === 'message_start') counts = { ...counts, ...usageCountsOf(event.message.usage) }
      else if (event.type === 'content_block_start') {
        const block = event.content_block as { type: string; text?: string; id?: string; name?: string }
        const kind = blockKind(block.type)
        if (kind === null) continue
        const opened: OpenBlock = { partIndex: nextPartIndex++, kind, id: block.id ?? '', name: block.name ?? '', text: '', signature: null }
        open.set(event.index, opened)
        sink.partStart(opened.partIndex, kind, kind === 'tool_input' ? { id: opened.id, name: opened.name } : undefined)
        if (kind === 'text' && block.text) { opened.text += block.text; sink.chunk(opened.partIndex, block.text) }
      } else if (event.type === 'content_block_delta') {
        const block = open.get(event.index)
        if (block === undefined) continue
        const delta = event.delta as { type: string; text?: string; thinking?: string; partial_json?: string; signature?: string }
        if (delta.type === 'signature_delta') { block.signature = delta.signature ?? null; continue }
        const fragment = delta.type === 'text_delta' ? delta.text : delta.type === 'thinking_delta' ? delta.thinking : delta.type === 'input_json_delta' ? delta.partial_json : undefined
        if (fragment === undefined || fragment.length === 0) continue
        block.text += fragment
        sink.chunk(block.partIndex, fragment)
      } else if (event.type === 'content_block_stop') {
        const block = open.get(event.index)
        if (block === undefined) continue
        open.delete(event.index)
        sink.partEnd(block.partIndex, block.text, block.kind === 'reasoning' && block.signature !== null ? { signature: block.signature } : undefined)
        if (block.kind === 'tool_input') toolCalls.push({ id: block.id, name: block.name, args: parseToolArgs(block.text) })
      } else if (event.type === 'message_delta') {
        counts = { ...counts, ...usageCountsOf(event.usage) }
        if (event.delta.stop_reason === 'max_tokens') finish = 'length'
      }
    }
    if (signal.aborted) throw abortError()
    for (const block of open.values()) sink.partEnd(block.partIndex, block.text)
    if (toolCalls.length > 0) finish = 'tool_calls'
    return { finish, usage: this.parseUsage(counts), toolCalls }
  }
}

function textBlock(part: ModelContentPart): unknown[] {
  return part.kind === 'text' && part.text.length > 0 ? [{ type: 'text', text: part.text }] : []
}

function userBlock(part: ModelContentPart): unknown[] {
  if (part.kind === 'image') return [{ type: 'image', source: { type: 'base64', media_type: part.mime, data: part.data } }]
  if (part.kind === 'document') return [{ type: 'document', source: { type: 'base64', media_type: part.mime, data: part.data }, title: part.name }]
  return textBlock(part)
}

function toolResultContent(part: Extract<ModelContentPart, { readonly kind: 'tool_result' }>): string | unknown[] {
  return part.media === undefined ? part.content : [{ type: 'text', text: part.content }, ...part.media.flatMap(userBlock)]
}

function blockKind(type: string): OpenBlock['kind'] | null {
  if (type === 'text') return 'text'
  if (type === 'thinking') return 'reasoning'
  if (type === 'tool_use') return 'tool_input'
  return null
}

function parseToolArgs(text: string): unknown {
  if (text.trim() === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    return { _raw: text }
  }
}

function mergeAdjacent(messages: EncodedMessage[]): EncodedMessage[] {
  const out: EncodedMessage[] = []
  for (const message of messages) {
    const last = out[out.length - 1]
    if (last !== undefined && last.role === message.role) last.content.push(...message.content)
    else out.push({ role: message.role, content: [...message.content] })
  }
  return out
}
