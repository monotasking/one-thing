import type { Usage } from '@onething/contract/session-records'
import type { ModelMessage } from '@onething/contract/stages'
import { Provider, ProviderHttpError, type ProviderCapabilities, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult } from './provider-base.js'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { ToolCallAssembler, type OpenAIChatChunk, type OpenAIToolCallDelta } from './provider-openai-chunk.js'

export interface OpenAIChatProviderOptions {
  readonly baseUrl: string
  readonly apiKey: string
  readonly fetch?: typeof fetch
}

export abstract class OpenAIChatProvider extends Provider {
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: false, imageOutput: false }

  constructor(protected readonly options: OpenAIChatProviderOptions) {
    super()
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    const doFetch = this.options.fetch ?? fetch
    const response = await doFetch(`${this.options.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.options.apiKey}` },
      body: JSON.stringify(this.requestBody(request)),
      signal: request.signal,
    })
    if (!response.ok || response.body === null) throw new ProviderHttpError(this.id, response.status, await response.text().catch(() => ''))
    return this.readStream(response.body, sink)
  }

  protected requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const messages: unknown[] = []
    if (request.system.length > 0) messages.push({ role: 'system', content: request.system })
    for (const message of request.messages) messages.push(...this.encodeMessage(message))
    const body: Record<string, unknown> = { model: request.modelId, messages, stream: true, stream_options: { include_usage: true } }
    if (request.tools.length > 0) body.tools = request.tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } }))
    if (request.params.temperature !== undefined) body.temperature = request.params.temperature
    if (request.params.maxTokens !== undefined) body.max_tokens = request.params.maxTokens
    Object.assign(body, request.params.extra ?? {})
    return body
  }

  protected encodeMessage(message: ModelMessage): unknown[] {
    if (message.role === 'tool') {
      return message.content.flatMap((part) => (part.kind === 'tool_result' ? [{ role: 'tool', tool_call_id: part.toolUseId, content: part.content }] : []))
    }
    const text = message.content.filter((p) => p.kind === 'text').map((p) => (p.kind === 'text' ? p.text : '')).join('')
    if (message.role === 'system') return [{ role: 'system', content: text }]
    if (message.role === 'user') return [{ role: 'user', content: text }]
    const toolCalls = message.content.flatMap((part) => (part.kind === 'tool_use' ? [{ id: part.id, type: 'function', function: { name: part.name, arguments: JSON.stringify(part.input ?? {}) } }] : []))
    const assistant: Record<string, unknown> = { role: 'assistant', content: text.length > 0 ? text : null }
    if (toolCalls.length > 0) assistant.tool_calls = toolCalls
    return [assistant]
  }

  protected parseUsage(raw: Record<string, unknown> | null | undefined): Usage {
    const usage: { -readonly [K in keyof Usage]: Usage[K] } = {
      inputTokens: Number(raw?.prompt_tokens ?? 0),
      outputTokens: Number(raw?.completion_tokens ?? 0),
    }
    const details = raw?.prompt_tokens_details as { cached_tokens?: number } | undefined
    if (details?.cached_tokens !== undefined) usage.cachedInputTokens = Number(details.cached_tokens)
    const completion = raw?.completion_tokens_details as { reasoning_tokens?: number } | undefined
    if (completion?.reasoning_tokens !== undefined) usage.reasoningTokens = Number(completion.reasoning_tokens)
    return usage
  }

  private async readStream(body: ReadableStream<Uint8Array>, sink: ProviderSink): Promise<ProviderStreamResult> {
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
    const events = body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream())
    for await (const event of events) {
      if (event.data === '[DONE]') continue
      const chunk = JSON.parse(event.data) as OpenAIChatChunk
      if (chunk.usage) usage = this.parseUsage(chunk.usage)
      for (const choice of chunk.choices ?? []) {
        const delta = choice.delta
        if (delta?.reasoning_content) append('reasoning', delta.reasoning_content)
        if (delta?.content) append('text', delta.content)
        if (delta?.tool_calls) {
          tools.push(delta.tool_calls)
          appendToolInput(delta.tool_calls)
        }
        if (choice.finish_reason === 'length') finish = 'length'
      }
    }
    closeOpen()
    for (const part of toolInputs.values()) sink.partEnd(part.partIndex, part.text)
    const toolCalls = tools.finish()
    if (toolCalls.length > 0) finish = 'tool_calls'
    return { finish, usage, toolCalls }
  }
}
