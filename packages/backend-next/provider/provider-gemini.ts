import { randomUUID } from 'node:crypto'
import { ApiError, FinishReason, GoogleGenAI, ThinkingLevel as GeminiThinkingLevel, type Content, type FunctionCall, type GenerateContentConfig, type GenerateContentParameters, type GenerateContentResponse, type GenerateContentResponseUsageMetadata, type Part } from '@google/genai'
import type { CredentialFault } from '@onething/contract/credentials'
import type { Usage } from '@onething/contract/session-records'
import type { ModelContentPart, ModelMedia, ModelMessage, ThinkingEffort, ThinkingLevel } from '@onething/contract/stages'
import { API_KEY_PLACEHOLDER, Provider, ProviderHttpError, abortError, endpointOf, listingFailure, listingKeyOf, requireApiKey, type ListedModel, type ProviderCapabilities, type ProviderEndpoint, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult, type ProviderToolCall } from './provider-base.js'

export interface GeminiProviderOptions {
  readonly baseUrl?: string
  readonly baseUrlOverride?: string | null
  readonly apiKey: string
  readonly fetch?: typeof fetch
  readonly maxRetries?: number
}

export const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/'

const NESTS_TOOL_MEDIA = /^gemini-([3-9]|\d{2})/
const TOOL_MEDIA_MIMES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])

export const GEMINI_DEFAULT_MAX_RETRIES = 2

export const GEMINI_THINKING_LEVELS: Readonly<Record<Exclude<ThinkingEffort, 'max'>, string>> = { minimal: GeminiThinkingLevel.MINIMAL, low: GeminiThinkingLevel.LOW, medium: GeminiThinkingLevel.MEDIUM, high: GeminiThinkingLevel.HIGH, xhigh: 'XHIGH' }

export abstract class GeminiProvider extends Provider {
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  private readonly client: GoogleGenAI

  constructor(protected readonly options: GeminiProviderOptions) {
    super()
    this.client = new GoogleGenAI({
      vertexai: false,
      apiKey: options.apiKey.length > 0 ? options.apiKey : API_KEY_PLACEHOLDER,
      httpOptions: {
        baseUrl: this.endpoint.current,
        retryOptions: { attempts: (options.maxRetries ?? GEMINI_DEFAULT_MAX_RETRIES) + 1 },
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      },
    })
  }

  override get endpoint(): ProviderEndpoint {
    return endpointOf(this.options.baseUrl ?? GEMINI_DEFAULT_BASE_URL, this.options.baseUrlOverride)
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
      for await (const model of await this.client.models.list({ config: { pageSize: 1000, abortSignal: signal } })) raws.push(model)
    } catch (err) {
      throw listingFailure(this.id, signal.aborted ? abortError() : err)
    }
    return this.listedModelsOf(raws)
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    requireApiKey(this.id, this.options.apiKey)
    if (request.signal.aborted) throw abortError()
    try {
      const body = this.requestBody(request)
      const stream = await this.client.models.generateContentStream({ ...body, config: { ...body.config, abortSignal: request.signal } })
      return await this.readStream(stream, sink, request.signal)
    } catch (err) {
      throw this.translate(err, request.signal)
    }
  }

  override keyFault(error: unknown): CredentialFault | null {
    const fault = super.keyFault(error)
    const perMinute = error instanceof ProviderHttpError && error.status === 429 && /per[_\s-]?minute/i.test(error.message)
    return fault === 'quota' && perMinute ? 'rate-limited' : fault
  }

  encode(request: ProviderStreamRequest): GenerateContentParameters {
    return this.requestBody(request)
  }

  protected requestBody(request: ProviderStreamRequest): GenerateContentParameters {
    const config: GenerateContentConfig = { automaticFunctionCalling: { disable: true } }
    if (request.system.length > 0) config.systemInstruction = request.system
    if (request.tools.length > 0) config.tools = [{ functionDeclarations: request.tools.map((tool) => ({ name: tool.name, description: tool.description, parametersJsonSchema: tool.inputSchema })) }]
    if (request.params.temperature !== undefined) config.temperature = request.params.temperature
    if (request.params.maxTokens !== undefined) config.maxOutputTokens = request.params.maxTokens
    Object.assign(config, this.thinkingFor(request))
    Object.assign(config, request.params.extra ?? {})
    return { model: request.modelId, contents: this.encodeMessages(request.messages, NESTS_TOOL_MEDIA.test(request.modelId)), config }
  }

  protected override thinkingBody(level: ThinkingLevel, modelId: string): Record<string, unknown> {
    if (level === 'off') return {}
    if (level === 'on') return this.thinkingShownBody(modelId)
    return { thinkingConfig: { includeThoughts: true, thinkingLevel: GEMINI_THINKING_LEVELS[level === 'max' ? 'xhigh' : level] } }
  }

  protected override thinkingShownBody(_modelId: string): Record<string, unknown> {
    return { thinkingConfig: { includeThoughts: true } }
  }

  protected encodeMessages(messages: readonly ModelMessage[], nestToolMedia: boolean): Content[] {
    const toolNames = new Map<string, string>()
    return mergeAdjacent(messages.flatMap((message) => this.encodeMessage(message, toolNames, nestToolMedia)))
  }

  protected encodeMessage(message: ModelMessage, toolNames: Map<string, string>, nestToolMedia: boolean): Content[] {
    if (message.role === 'assistant') return assistantContents(message.content, toolNames, nestToolMedia)
    const parts = message.role === 'user' ? message.content.flatMap(userPart) : message.content.flatMap(textPart)
    return parts.length === 0 ? [] : [{ role: 'user', parts }]
  }

  protected parseUsage(raw: GenerateContentResponseUsageMetadata): Usage {
    const thoughts = raw.thoughtsTokenCount
    const usage: { -readonly [K in keyof Usage]: Usage[K] } = {
      inputTokens: raw.promptTokenCount ?? 0,
      outputTokens: (raw.candidatesTokenCount ?? 0) + (thoughts ?? 0),
    }
    if (raw.cachedContentTokenCount !== undefined) usage.cachedInputTokens = raw.cachedContentTokenCount
    if (thoughts !== undefined) usage.reasoningTokens = thoughts
    return usage
  }

  private finishOf(reason: FinishReason): ProviderStreamResult['finish'] {
    if (reason === FinishReason.STOP || reason === FinishReason.FINISH_REASON_UNSPECIFIED) return 'stop'
    if (reason === FinishReason.MAX_TOKENS) return 'length'
    throw new ProviderHttpError(this.id, 0, `finishReason ${reason}`)
  }

  private translate(err: unknown, signal: AbortSignal): unknown {
    if (signal.aborted) return abortError()
    if (err instanceof ApiError) return new ProviderHttpError(this.id, err.status, err.message)
    return err
  }

  private async readStream(stream: AsyncIterable<GenerateContentResponse>, sink: ProviderSink, signal: AbortSignal): Promise<ProviderStreamResult> {
    const parts = new GeminiStreamParts(sink)
    let usage: Usage = { inputTokens: 0, outputTokens: 0 }
    let finish: ProviderStreamResult['finish'] = 'stop'
    for await (const response of stream) {
      const blocked = response.promptFeedback?.blockReason
      if (blocked !== undefined) throw new ProviderHttpError(this.id, 0, `blockReason ${blocked}:${response.promptFeedback?.blockReasonMessage ?? ''}`)
      if (response.usageMetadata !== undefined) usage = this.parseUsage(response.usageMetadata)
      const candidate = response.candidates?.[0]
      for (const part of candidate?.content?.parts ?? []) {
        if (part.functionCall !== undefined) parts.functionCall(part.functionCall, part.thoughtSignature)
        else if (part.text !== undefined && part.thought === true) parts.thought(part.text, part.thoughtSignature)
        else if (part.text !== undefined) parts.text(part.text, part.thoughtSignature)
      }
      if (candidate?.finishReason !== undefined) finish = this.finishOf(candidate.finishReason)
    }
    if (signal.aborted) throw abortError()
    parts.close()
    if (finish === 'stop' && parts.toolCalls.length > 0) finish = 'tool_calls'
    return { finish, usage, toolCalls: parts.toolCalls }
  }
}

interface OpenBlock {
  readonly partIndex: number
  readonly kind: 'text' | 'reasoning'
  text: string
  signature: string | null
}

class GeminiStreamParts {
  readonly toolCalls: ProviderToolCall[] = []
  private nextPartIndex = 0
  private open: OpenBlock | null = null

  constructor(private readonly sink: ProviderSink) {}

  functionCall(functionCall: FunctionCall, signature: string | undefined): void {
    if (this.open?.kind === 'text') this.close()
    this.carrySignature(signature)
    const call: ProviderToolCall = { id: functionCall.id ?? `call_${randomUUID()}`, name: functionCall.name ?? '', args: functionCall.args ?? {} }
    const partIndex = this.nextPartIndex++
    const args = JSON.stringify(call.args)
    this.sink.partStart(partIndex, 'tool_input', { id: call.id, name: call.name })
    this.sink.chunk(partIndex, args)
    this.sink.partEnd(partIndex, args)
    this.toolCalls.push(call)
  }

  thought(text: string, signature: string | undefined): void {
    const block = this.ensure('reasoning')
    if (signature !== undefined) block.signature = signature
    this.append(block, text)
  }

  text(text: string, signature: string | undefined): void {
    if (this.open?.kind !== 'text') this.carrySignature(signature)
    if (text.length > 0) this.append(this.ensure('text'), text)
  }

  close(signature?: string): void {
    const block = this.open
    if (block === null) return
    this.open = null
    const kept = signature ?? block.signature
    this.sink.partEnd(block.partIndex, block.text, block.kind === 'reasoning' && kept !== null ? { thoughtSignature: kept } : undefined)
  }

  private carrySignature(signature: string | undefined): void {
    if (this.open?.kind === 'reasoning') this.close(signature)
    else if (this.open === null && signature !== undefined) {
      this.start('reasoning')
      this.close(signature)
    }
  }

  private ensure(kind: OpenBlock['kind']): OpenBlock {
    if (this.open !== null && this.open.kind === kind) return this.open
    this.close()
    return this.start(kind)
  }

  private start(kind: OpenBlock['kind']): OpenBlock {
    const block: OpenBlock = { partIndex: this.nextPartIndex++, kind, text: '', signature: null }
    this.sink.partStart(block.partIndex, kind)
    this.open = block
    return block
  }

  private append(block: OpenBlock, text: string): void {
    if (text.length === 0) return
    block.text += text
    this.sink.chunk(block.partIndex, text)
  }
}

function assistantContents(content: readonly ModelContentPart[], toolNames: Map<string, string>, nestToolMedia: boolean): Content[] {
  const out: Content[] = []
  let model: Part[] = []
  let results: Part[] = []
  let besideResults: Part[] = []
  let signed: { readonly text: string; readonly signature: string } | null = null
  const releaseSigned = (): void => {
    if (signed === null) return
    model.push({ text: signed.text, thought: true, thoughtSignature: signed.signature })
    signed = null
  }
  const pushModel = (part: Part): void => {
    if (signed === null) model.push(part)
    else {
      model.push({ ...part, thoughtSignature: signed.signature })
      signed = null
    }
  }
  const closeStep = (): void => {
    releaseSigned()
    if (model.length > 0) out.push({ role: 'model', parts: model })
    if (results.length > 0) out.push({ role: 'user', parts: [...results, ...besideResults] })
    model = []
    results = []
    besideResults = []
  }
  for (const part of content) {
    if (part.kind === 'tool_result') {
      const { shown, note } = toolMediaOf(part.media ?? [])
      const said = [part.content, ...note].join('\n')
      const nested = nestToolMedia && shown.length > 0 ? { parts: shown } : {}
      if (!nestToolMedia) besideResults.push(...shown)
      results.push({ functionResponse: { id: part.toolUseId, name: toolNames.get(part.toolUseId) ?? part.toolUseId, response: part.isError ? { error: said } : { output: said }, ...nested } })
      continue
    }
    if (part.kind === 'tool_use') {
      toolNames.set(part.id, part.name)
      pushModel({ functionCall: { id: part.id, name: part.name, args: recordOf(part.input) } })
      continue
    }
    if (results.length > 0) closeStep()
    if (part.kind === 'text' && part.text.length > 0) pushModel({ text: part.text })
    else if (part.kind === 'reasoning' && part.thoughtSignature !== undefined) {
      releaseSigned()
      signed = { text: part.text, signature: part.thoughtSignature }
    }
  }
  closeStep()
  return out
}

function toolMediaOf(media: readonly ModelMedia[]): { readonly shown: { readonly inlineData: { readonly mimeType: string; readonly data: string } }[]; readonly note: readonly string[] } {
  const accepted = media.filter(({ mime }) => TOOL_MEDIA_MIMES.has(mime))
  const refused = media.filter(({ mime }) => !TOOL_MEDIA_MIMES.has(mime))
  return {
    shown: accepted.map(({ mime, data }) => ({ inlineData: { mimeType: mime, data } })),
    note: refused.map(({ name, mime }) => `[图片 ${name} 没有给你看:Gemini 不收 ${mime},转成 PNG 再读]`),
  }
}

function textPart(part: ModelContentPart): Part[] {
  return part.kind === 'text' && part.text.length > 0 ? [{ text: part.text }] : []
}

function userPart(part: ModelContentPart): Part[] {
  if (part.kind === 'image' || part.kind === 'document') return [{ inlineData: { mimeType: part.mime, data: part.data } }]
  return textPart(part)
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function mergeAdjacent(contents: Content[]): Content[] {
  const out: Content[] = []
  for (const content of contents) {
    const last = out[out.length - 1]
    if (last !== undefined && last.role === content.role) last.parts = [...(last.parts ?? []), ...(content.parts ?? [])]
    else out.push({ role: content.role, parts: [...(content.parts ?? [])] })
  }
  return out
}
