import type { Usage } from '@onething/contract/session-records'
import type { ModelMessage } from '@onething/contract/stages'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { Provider, ProviderHttpError, type ProviderCapabilities, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult, type ProviderToolCall } from './provider-base.js'

export interface AnthropicMessagesProviderOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly fetch?: typeof fetch
  readonly version?: string
}

export const ANTHROPIC_MESSAGES_VERSION = '2023-06-01'

export const ANTHROPIC_MAX_TOKENS_WHEN_MODEL_UNKNOWN = 8_192

interface AnthropicBlock {
  readonly type: string
  readonly text?: string
  readonly id?: string
  readonly name?: string
}

interface AnthropicEvent {
  readonly type: string
  readonly index?: number
  readonly message?: { readonly usage?: Record<string, unknown> }
  readonly content_block?: AnthropicBlock
  readonly delta?: { readonly type?: string; readonly text?: string; readonly thinking?: string; readonly partial_json?: string; readonly stop_reason?: string | null }
  readonly usage?: Record<string, unknown>
  readonly error?: { readonly type?: string; readonly message?: string }
}

interface OpenBlock {
  readonly partIndex: number
  readonly kind: 'text' | 'reasoning' | 'tool_input'
  readonly id: string
  readonly name: string
  text: string
}

export abstract class AnthropicMessagesProvider extends Provider {
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }

  constructor(protected readonly options: AnthropicMessagesProviderOptions) {
    super()
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    const doFetch = this.options.fetch ?? fetch
    const response = await doFetch(`${this.options.baseUrl.replace(/\/$/, '')}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': this.options.apiKey, 'anthropic-version': this.options.version ?? ANTHROPIC_MESSAGES_VERSION },
      body: JSON.stringify(this.requestBody(request)),
      signal: request.signal,
    })
    if (!response.ok || response.body === null) throw new ProviderHttpError(this.id, response.status, await response.text().catch(() => ''))
    return this.readStream(response.body, sink)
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
    Object.assign(body, request.params.extra ?? {})
    return body
  }

  protected encodeMessage(message: ModelMessage): Array<{ role: 'user' | 'assistant'; content: unknown[] }> {
    if (message.role === 'tool') {
      const blocks = message.content.flatMap((part) => (part.kind === 'tool_result' ? [{ type: 'tool_result', tool_use_id: part.toolUseId, content: part.content, is_error: part.isError }] : []))
      return blocks.length > 0 ? [{ role: 'user', content: blocks }] : []
    }
    const blocks = message.content.flatMap((part): unknown[] => {
      if (part.kind === 'text') return part.text.length > 0 ? [{ type: 'text', text: part.text }] : []
      if (part.kind === 'tool_use') return [{ type: 'tool_use', id: part.id, name: part.name, input: part.input ?? {} }]
      return []
    })
    if (blocks.length === 0) return []
    return [{ role: message.role === 'assistant' ? 'assistant' : 'user', content: blocks }]
  }

  protected parseUsage(raw: Record<string, unknown> | null | undefined, previous: Usage): Usage {
    const usage: { -readonly [K in keyof Usage]: Usage[K] } = { ...previous }
    if (typeof raw?.input_tokens === 'number') usage.inputTokens = raw.input_tokens
    if (typeof raw?.output_tokens === 'number') usage.outputTokens = raw.output_tokens
    if (typeof raw?.cache_read_input_tokens === 'number') usage.cachedInputTokens = raw.cache_read_input_tokens
    return usage
  }

  private async readStream(body: ReadableStream<Uint8Array>, sink: ProviderSink): Promise<ProviderStreamResult> {
    let usage: Usage = { inputTokens: 0, outputTokens: 0 }
    let finish: ProviderStreamResult['finish'] = 'stop'
    let nextPartIndex = 0
    const open = new Map<number, OpenBlock>()
    const toolCalls: ProviderToolCall[] = []
    const events = body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream())
    for await (const frame of events) {
      const event = JSON.parse(frame.data) as AnthropicEvent
      if (event.type === 'error') throw new ProviderHttpError(this.id, 0, `${event.error?.type ?? 'error'}: ${event.error?.message ?? ''}`)
      if (event.type === 'message_start') usage = this.parseUsage(event.message?.usage, usage)
      else if (event.type === 'content_block_start' && event.index !== undefined && event.content_block !== undefined) {
        const kind = blockKind(event.content_block.type)
        if (kind === null) continue
        const block: OpenBlock = { partIndex: nextPartIndex++, kind, id: event.content_block.id ?? '', name: event.content_block.name ?? '', text: '' }
        open.set(event.index, block)
        sink.partStart(block.partIndex, kind, kind === 'tool_input' ? { id: block.id, name: block.name } : undefined)
        if (kind === 'text' && event.content_block.text) { block.text += event.content_block.text; sink.chunk(block.partIndex, event.content_block.text) }
      } else if (event.type === 'content_block_delta' && event.index !== undefined) {
        const block = open.get(event.index)
        const fragment = event.delta?.type === 'text_delta' ? event.delta.text : event.delta?.type === 'thinking_delta' ? event.delta.thinking : event.delta?.type === 'input_json_delta' ? event.delta.partial_json : undefined
        if (block === undefined || fragment === undefined || fragment.length === 0) continue
        block.text += fragment
        sink.chunk(block.partIndex, fragment)
      } else if (event.type === 'content_block_stop' && event.index !== undefined) {
        const block = open.get(event.index)
        if (block === undefined) continue
        open.delete(event.index)
        sink.partEnd(block.partIndex, block.text)
        if (block.kind === 'tool_input') toolCalls.push({ id: block.id, name: block.name, args: parseToolArgs(block.text) })
      } else if (event.type === 'message_delta') {
        usage = this.parseUsage(event.usage, usage)
        if (event.delta?.stop_reason === 'max_tokens') finish = 'length'
      }
    }
    for (const block of open.values()) sink.partEnd(block.partIndex, block.text)
    if (toolCalls.length > 0) finish = 'tool_calls'
    return { finish, usage, toolCalls }
  }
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

function mergeAdjacent(messages: Array<{ role: 'user' | 'assistant'; content: unknown[] }>): Array<{ role: 'user' | 'assistant'; content: unknown[] }> {
  const out: Array<{ role: 'user' | 'assistant'; content: unknown[] }> = []
  for (const message of messages) {
    const last = out[out.length - 1]
    if (last !== undefined && last.role === message.role) last.content.push(...message.content)
    else out.push({ role: message.role, content: [...message.content] })
  }
  return out
}
