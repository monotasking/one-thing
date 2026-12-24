import OpenAI from 'openai'
import type { Usage } from '@onething/contract/session-records'
import type { ModelContentPart, ModelMessage, ThinkingLevel } from '@onething/contract/stages'
import { Provider, ProviderHttpError, abortError, apiKeyForRequest, clientApiKey, endpointOf, listingKeyOf, noteRejectedApiKey, type ApiKeySource, type ListedModel, type ProviderCapabilities, type ProviderEndpoint, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult } from './provider-base.js'
import { listOpenAIModels } from './provider-openai-chat.js'
import { ToolCallAssembler } from './provider-openai-chunk.js'

export interface OpenAIResponsesProviderOptions {
  readonly baseUrl: string
  readonly baseUrlOverride?: string | null
  readonly apiKey: string | ApiKeySource
  readonly fetch?: typeof fetch
  readonly maxRetries?: number
  readonly defaultHeaders?: Readonly<Record<string, string>>
}

export interface ResponsesErrorDetail {
  readonly code: string | null
  readonly param: string | null
  readonly message: string
}

export interface ResponsesErrorExplanation {
  readonly message: string
  readonly status?: number
}

const ENCRYPTED_REASONING_INCLUDE = 'reasoning.encrypted_content'

interface OpenOutputItem {
  readonly partIndex: number
  readonly kind: 'text' | 'reasoning' | 'tool_input'
  text: string
  summaryIndex: number
}

export abstract class OpenAIResponsesProvider extends Provider {
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  private readonly client: OpenAI

  constructor(protected readonly options: OpenAIResponsesProviderOptions) {
    super()
    this.client = new OpenAI({
      apiKey: clientApiKey(options.apiKey), baseURL: this.endpoint.current,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
      ...(options.defaultHeaders === undefined ? {} : { defaultHeaders: options.defaultHeaders }),
    })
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
      const stream = await this.client.responses.create(this.requestBody(request) as unknown as OpenAI.Responses.ResponseCreateParamsStreaming, { signal: request.signal, headers: { authorization: `Bearer ${apiKey}` } })
      return await this.readStream(stream, sink, request.signal)
    } catch (err) {
      throw this.translate(err)
    }
  }

  protected requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const body: Record<string, unknown> = { model: request.modelId }
    if (request.system.length > 0) body.instructions = request.system
    body.input = request.messages.flatMap((message) => this.encodeMessage(message))
    body.store = false
    if (this.declaresReasoning(request.modelId)) body.include = [ENCRYPTED_REASONING_INCLUDE]
    body.stream = true
    if (request.tools.length > 0) body.tools = request.tools.map((tool) => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.inputSchema, strict: false }))
    if (request.params.temperature !== undefined) body.temperature = request.params.temperature
    if (request.params.maxTokens !== undefined) body.max_output_tokens = request.params.maxTokens
    Object.assign(body, this.thinkingFor(request))
    Object.assign(body, request.params.extra ?? {})
    return body
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (level === 'on') return this.thinkingShownBody()
    if (level !== 'off') return { reasoning: { effort: level, summary: 'auto' } }
    const model = this.model(modelId)
    return model !== null && model.thinking.levels.includes('off') ? { reasoning: { effort: 'none' } } : {}
  }

  protected override thinkingShownBody(): Record<string, unknown> {
    return { reasoning: { summary: 'auto' } }
  }

  private declaresReasoning(modelId: string): boolean {
    const model = this.model(modelId)
    return model !== null && model.thinking.levels.some((level) => level !== 'off')
  }

  encode(request: ProviderStreamRequest): Record<string, unknown> {
    return this.requestBody(request)
  }

  protected encodeMessage(message: ModelMessage): unknown[] {
    if (message.role === 'system') {
      const content = message.content.flatMap(inputText)
      return content.length === 0 ? [] : [{ type: 'message', role: 'developer', content }]
    }
    if (message.role === 'user') {
      const content = message.content.flatMap(userInput)
      return content.length === 0 ? [] : [{ type: 'message', role: 'user', content }]
    }
    const out: unknown[] = []
    let pendingText: unknown[] = []
    const flush = (): void => {
      if (pendingText.length === 0) return
      out.push({ type: 'message', role: 'assistant', content: pendingText })
      pendingText = []
    }
    for (const part of message.content) {
      if (part.kind === 'text') {
        if (part.text.length > 0) pendingText.push({ type: 'output_text', text: part.text })
        continue
      }
      const item = assistantItem(part)
      if (item === null) continue
      flush()
      out.push(item)
    }
    flush()
    return out
  }

  protected parseUsage(raw: OpenAI.Responses.ResponseUsage | null | undefined): Usage {
    const usage: { -readonly [K in keyof Usage]: Usage[K] } = {
      inputTokens: raw?.input_tokens ?? 0,
      outputTokens: raw?.output_tokens ?? 0,
    }
    const cached = raw?.input_tokens_details?.cached_tokens
    if (cached !== undefined) usage.cachedInputTokens = cached
    const written = raw?.input_tokens_details?.cache_write_tokens
    if (written !== undefined) usage.cacheWriteInputTokens = written
    const reasoning = raw?.output_tokens_details?.reasoning_tokens
    if (reasoning !== undefined) usage.reasoningTokens = reasoning
    return usage
  }

  protected explainError(_error: ResponsesErrorDetail): ResponsesErrorExplanation | null {
    return null
  }

  private translate(err: unknown): unknown {
    if (err instanceof OpenAI.APIUserAbortError) return abortError()
    if (err instanceof OpenAI.APIError) {
      noteRejectedApiKey(this.options.apiKey, err.status)
      const explained = this.explainError({ code: err.code ?? null, param: err.param ?? null, message: err.message })
      return new ProviderHttpError(this.id, err.status ?? explained?.status ?? 0, explained?.message ?? err.message, err.code ?? err.type ?? null)
    }
    return err
  }

  private streamError(error: { readonly code?: string | null; readonly param?: string | null; readonly message?: string } | null | undefined): ProviderHttpError {
    const detail: ResponsesErrorDetail = { code: error?.code ?? null, param: error?.param ?? null, message: error?.message ?? '' }
    const explained = this.explainError(detail)
    return new ProviderHttpError(this.id, explained?.status ?? 0, explained?.message ?? `${detail.code ?? 'error'}:${detail.message}`, detail.code)
  }

  private async readStream(stream: AsyncIterable<OpenAI.Responses.ResponseStreamEvent>, sink: ProviderSink, signal: AbortSignal): Promise<ProviderStreamResult> {
    const tools = new ToolCallAssembler()
    let usage: Usage = { inputTokens: 0, outputTokens: 0 }
    let finish: ProviderStreamResult['finish'] = 'stop'
    let nextPartIndex = 0
    const open = new Map<number, OpenOutputItem>()
    const openItem = (outputIndex: number, kind: OpenOutputItem['kind'], tool?: { id: string; name: string }): OpenOutputItem => {
      const item: OpenOutputItem = { partIndex: nextPartIndex++, kind, text: '', summaryIndex: 0 }
      open.set(outputIndex, item)
      sink.partStart(item.partIndex, kind, tool)
      return item
    }
    const append = (item: OpenOutputItem, text: string): void => {
      if (text.length === 0) return
      item.text += text
      sink.chunk(item.partIndex, text)
    }
    const close = (outputIndex: number, annotations?: Readonly<Record<string, unknown>>): void => {
      const item = open.get(outputIndex)
      if (item === undefined) return
      open.delete(outputIndex)
      sink.partEnd(item.partIndex, item.text, annotations)
    }
    for await (const event of stream) {
      if (event.type === 'response.output_text.delta') {
        append(open.get(event.output_index) ?? openItem(event.output_index, 'text'), event.delta)
      } else if (event.type === 'response.reasoning_summary_text.delta') {
        const item = open.get(event.output_index) ?? openItem(event.output_index, 'reasoning')
        if (event.summary_index !== item.summaryIndex && item.text.length > 0) append(item, '\n\n')
        item.summaryIndex = event.summary_index
        append(item, event.delta)
      } else if (event.type === 'response.output_item.added' && event.item.type === 'function_call') {
        tools.push([{ index: event.output_index, id: event.item.call_id, function: { name: event.item.name } }])
        openItem(event.output_index, 'tool_input', { id: event.item.call_id, name: event.item.name })
      } else if (event.type === 'response.function_call_arguments.delta') {
        const item = open.get(event.output_index)
        if (item === undefined || item.kind !== 'tool_input') continue
        tools.push([{ index: event.output_index, function: { arguments: event.delta } }])
        append(item, event.delta)
      } else if (event.type === 'response.output_item.done') {
        const done = event.item
        if (done.type === 'function_call') {
          const item = open.get(event.output_index)
          if (item !== undefined && item.text.length === 0 && done.arguments.length > 0) {
            tools.push([{ index: event.output_index, function: { arguments: done.arguments } }])
            append(item, done.arguments)
          }
          close(event.output_index)
        } else if (done.type === 'reasoning') {
          const encryptedContent = done.encrypted_content ?? null
          if (encryptedContent !== null && !open.has(event.output_index)) openItem(event.output_index, 'reasoning')
          close(event.output_index, encryptedContent === null ? undefined : { encryptedContent })
        } else close(event.output_index)
      } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
        usage = this.parseUsage(event.response.usage)
        finish = event.response.incomplete_details?.reason === 'max_output_tokens' ? 'length' : 'stop'
      } else if (event.type === 'response.failed') {
        throw this.streamError(event.response.error)
      } else if (event.type === 'error') {
        throw this.streamError(event)
      }
    }
    if (signal.aborted) throw abortError()
    for (const outputIndex of [...open.keys()]) close(outputIndex)
    const toolCalls = tools.finish()
    if (toolCalls.length > 0) finish = 'tool_calls'
    return { finish, usage, toolCalls }
  }
}

function inputText(part: ModelContentPart): unknown[] {
  return part.kind === 'text' && part.text.length > 0 ? [{ type: 'input_text', text: part.text }] : []
}

function userInput(part: ModelContentPart): unknown[] {
  if (part.kind === 'image') return [{ type: 'input_image', image_url: dataUrl(part.mime, part.data), detail: 'auto' }]
  if (part.kind === 'document') return [{ type: 'input_file', filename: part.name, file_data: dataUrl(part.mime, part.data) }]
  return inputText(part)
}

function assistantItem(part: ModelContentPart): unknown {
  if (part.kind === 'reasoning') return part.encryptedContent === undefined ? null : { type: 'reasoning', summary: [], encrypted_content: part.encryptedContent }
  if (part.kind === 'tool_use') return { type: 'function_call', call_id: part.id, name: part.name, arguments: JSON.stringify(part.input ?? {}) }
  if (part.kind === 'tool_result') return { type: 'function_call_output', call_id: part.toolUseId, output: toolOutput(part) }
  return null
}

function toolOutput(part: Extract<ModelContentPart, { readonly kind: 'tool_result' }>): string | unknown[] {
  return part.media === undefined ? part.content : [{ type: 'input_text', text: part.content }, ...part.media.flatMap(userInput)]
}

function dataUrl(mime: string, base64: string): string {
  return `data:${mime};base64,${base64}`
}
