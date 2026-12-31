import type { BudgetSegment, RequestBudget, Usage } from '@onething/contract/session-records'
import type { ModelMessage, PartKind, RequestAfter, RequestAttribution, RequestBefore, RequestParams, ToolSpec } from '@onething/contract/stages'
import { CHARS_PER_TOKEN, countRequestTokens, mediaIn, mediaTokensOf, messageText } from '@onething/contract/token-count'
import type { Clock } from '@onething/backend-next/clock'
import type { ExtensionHost, StageContext } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import { ProviderHttpError, type ModelInfo, type ProviderStreamResult, type ProviderToolCall, type Tokenizer, type ToolInputPart, type ToolRanElsewhere } from '@onething/backend-next/provider'
import { SignalBatch, type SignalBus } from '@onething/backend-next/signal'
import { ContextProjection, type ProjectionInput } from './provider-call-projection.js'
import type { ProviderRegistry } from './provider-call-registry.js'

export interface ModelStreamInput {
  readonly runId: string
  readonly branchId: string
  readonly index: number
  readonly providerId: string
  readonly modelId: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly tools: readonly ToolSpec[]
  readonly params: RequestParams
  readonly signal: AbortSignal
  readonly attribution?: RequestAttribution
}

const TURN_PURPOSE = 'turn'
const FALLBACK_METHOD = 'chars/4'
const NOT_ABOUT_THE_MODEL = new Set([401, 402, 403, 429])
const MODEL_GONE_MARKERS: readonly RegExp[] = [
  /model[_\s-]?not[_\s-]?(found|exists?)\b/i,
  /not found the model|no such model|is not a valid model/i,
  /\bmodels?\b[\s`'"/:]*[\w.:/@-]+[`'"]?\s+(does not exist|(is )?not found|is no longer available|(is|was|has been) (deprecated|retired|discontinued|decommissioned|removed))/i,
  /not_found_error[^\n]{0,80}?\bmodel\b/i,
  /模型[^,。,;;\n]{0,20}(不存在|已下线|已停用|已退役)/,
]

export function isModelGone(err: unknown): err is ProviderHttpError {
  if (!(err instanceof ProviderHttpError) || NOT_ABOUT_THE_MODEL.has(err.status) || err.status >= 500) return false
  return MODEL_GONE_MARKERS.some((marker) => marker.test(`${err.code ?? ''} ${err.message}`))
}

export interface ModelStreamRecorder {
  recipe(request: RequestBefore, budget: RequestBudget): Promise<void>
  partEnd(part: { requestIndex: number; partIndex: number; kind: Exclude<PartKind, 'tool_input'>; raw: string; content: string; annotations: Readonly<Record<string, unknown>>; startedAt: number; endedAt: number; truncated: boolean }): Promise<void>
  toolRan(requestIndex: number, tool: ToolRanElsewhere): Promise<void>
  response(index: number, usage: Usage, finish: RequestAfter['finish']): Promise<void>
  error(index: number, error: { name: string; message: string; status?: number }): Promise<void>
}

export interface ModelStreamOutcome {
  readonly finish: ProviderStreamResult['finish']
  readonly usage: Usage
  readonly toolCalls: readonly ProviderToolCall[]
}

export interface PartChunkSignal {
  readonly sessionId: string
  readonly runId: string
  readonly requestIndex: number
  readonly partIndex: number
  readonly kind: PartKind
  readonly text: string
  readonly seq: number
  readonly tool?: ToolInputPart
}

export const PART_CHUNK_SIGNAL = 'part.chunk'

type PartChunkSource = Omit<PartChunkSignal, 'text' | 'seq'>

interface OpenPart {
  readonly kind: PartKind
  readonly startedAt: number
  readonly batch: SignalBatch<PartChunkSource>
  text: string
  chunks: number
}

export interface CompleteInput {
  readonly providerId: string
  readonly modelId: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly purpose: string
  readonly params?: RequestParams
  readonly tools?: readonly ToolSpec[]
  readonly onText?: (type: 'text' | 'thinking', text: string) => void
  readonly signal?: AbortSignal
}

export interface ModelCallsOptions {
  readonly providers: ProviderRegistry
  readonly stages: ExtensionHost
  readonly signals: SignalBus
  readonly clock: Clock
  readonly log: Logger
}

export interface InFlightPart {
  readonly requestIndex: number
  readonly partIndex: number
  readonly kind: PartKind
  readonly text: string
  readonly seq: number
  readonly tool?: ToolInputPart
}

export class ModelCalls {
  private readonly inFlightByRun = new Map<string, Map<number, InFlightPart>>()
  private readonly calibrations = new Map<string, number>()

  private readonly projection: ContextProjection

  constructor(private readonly options: ModelCallsOptions) {
    this.projection = new ContextProjection(options.providers)
  }

  countTokens(input: ProjectionInput): number {
    return this.projection.project(input)
  }

  info(spaceId: string, providerId: string, modelId: string): ModelInfo | null {
    return this.options.providers.refused(spaceId, providerId) ? null : this.options.providers.info(spaceId, providerId, modelId)
  }

  inFlight(runId: string): readonly InFlightPart[] {
    return [...(this.inFlightByRun.get(runId)?.values() ?? [])]
  }

  async open(spaceId: string, providerId: string, signal: AbortSignal): Promise<() => void> {
    return await this.options.providers.lookup(spaceId, providerId)?.open(signal) ?? (() => undefined)
  }

  async stream(input: ModelStreamInput, recorder: ModelStreamRecorder, ctx: StageContext): Promise<ModelStreamOutcome> {
    const release = await this.open(ctx.spaceId, input.providerId, input.signal)
    try {
      return await this.streamOpened(input, recorder, ctx)
    } finally {
      release()
    }
  }

  private async streamOpened(input: ModelStreamInput, recorder: ModelStreamRecorder, ctx: StageContext): Promise<ModelStreamOutcome> {
    const { stages, providers, signals, clock } = this.options
    const now = (): number => clock.now()
    const { providerId, modelId, system, messages, tools } = input
    const sized: ProjectionInput = { sessionId: ctx.sessionId, spaceId: ctx.spaceId, providerId, modelId, system, messages, tools }
    const before: RequestBefore = { runId: input.runId, index: input.index, providerId, modelId, system, messages, tools, inputTokens: this.projection.project(sized), params: input.params }
    const request = await stages.transform('request.before', before, ctx)
    const modelKey = `${request.providerId}/${request.modelId}`
    const provider = providers.get(ctx.spaceId, request.providerId)
    const counted = buildBudget(request, input.attribution, provider.tokenizer(request.modelId), this.calibrations.get(modelKey) ?? 1)
    await recorder.recipe(request, counted.budget)
    const openParts = new Map<number, OpenPart>()
    const inFlight = new Map<number, InFlightPart>()
    this.inFlightByRun.set(input.runId, inFlight)
    const keyOf = (partIndex: number): number => input.index * 1_000_000 + partIndex
    const sent = {
      emit: (name: string, frame: PartChunkSignal): void => {
        const key = keyOf(frame.partIndex)
        const tool = frame.tool === undefined ? {} : { tool: frame.tool }
        inFlight.set(key, { requestIndex: frame.requestIndex, partIndex: frame.partIndex, kind: frame.kind, text: (inFlight.get(key)?.text ?? '') + frame.text, seq: frame.seq, ...tool })
        signals.emit(name, frame)
      },
    }
    const endPart = async (partIndex: number, content: string, truncated: boolean, annotations: Readonly<Record<string, unknown>> = {}, after: Promise<void> | null = null): Promise<void> => {
      const part = openParts.get(partIndex)
      if (!part) return
      part.batch.flush()
      openParts.delete(partIndex)
      inFlight.delete(keyOf(partIndex))
      const kind = part.kind
      if (kind === 'tool_input') return
      if (after !== null) await after
      const base = { runId: input.runId, requestIndex: input.index, partIndex, kind, raw: content, content, annotations }
      const final = await stages.transform('part.end', base, ctx)
      await recorder.partEnd({ requestIndex: input.index, partIndex, kind, raw: content, content: typeof final.content === 'string' ? final.content : content, annotations: final.annotations, startedAt: part.startedAt, endedAt: now(), truncated })
    }
    const pendingEnds: Promise<void>[] = []
    let toolLanded: Promise<void> | null = null
    const sink = {
      partStart: (partIndex: number, kind: PartKind, tool?: ToolInputPart) => {
        const source: PartChunkSource = { sessionId: ctx.sessionId, runId: input.runId, requestIndex: input.index, partIndex, kind, ...(tool === undefined ? {} : { tool }) }
        openParts.set(partIndex, { kind, startedAt: now(), text: '', chunks: 0, batch: new SignalBatch(sent, clock, PART_CHUNK_SIGNAL, source) })
      },
      chunk: (partIndex: number, text: string) => {
        const part = openParts.get(partIndex)
        if (!part) return
        part.text += text
        part.chunks += 1
        part.batch.write(text)
        stages.observe('part.chunk', { runId: input.runId, requestIndex: input.index, partIndex, kind: part.kind, text, seq: part.chunks }, ctx)
      },
      partEnd: (partIndex: number, content: string, annotations?: Readonly<Record<string, unknown>>) => { pendingEnds.push(endPart(partIndex, content, false, annotations, toolLanded)) },
      toolRan: (tool: ToolRanElsewhere) => {
        toolLanded = Promise.all(pendingEnds).then(() => recorder.toolRan(input.index, tool))
        pendingEnds.push(toolLanded)
      },
    }
    let result: ProviderStreamResult
    try {
      result = await provider.streamTurn({ modelId: request.modelId, system: request.system, messages: request.messages, tools: request.tools, params: request.params, signal: input.signal, origin: { sessionId: ctx.sessionId, branchId: input.branchId, purpose: TURN_PURPOSE } }, sink)
    } catch (err) {
      for (const [partIndex, part] of [...openParts.entries()]) pendingEnds.push(endPart(partIndex, part.text, true, {}, toolLanded))
      await Promise.all(pendingEnds)
      this.inFlightByRun.delete(input.runId)
      const error = err instanceof Error ? { name: err.name, message: err.message, ...(hasStatus(err) ? { status: err.status } : {}) } : { name: 'Error', message: String(err) }
      await recorder.error(input.index, error)
      stages.observe('request.after', { ...request, purpose: TURN_PURPOSE, usage: { inputTokens: 0, outputTokens: 0 }, finish: 'error', error: { name: error.name, message: error.message } }, ctx)
      throw this.explained(err, ctx.spaceId, request.providerId, request.modelId)
    }
    for (const [partIndex, part] of [...openParts.entries()]) pendingEnds.push(endPart(partIndex, part.text, false, {}, toolLanded))
    await Promise.all(pendingEnds)
    this.inFlightByRun.delete(input.runId)
    if (result.usage.inputTokens > 0 && counted.rawTokens > 0) this.calibrations.set(modelKey, Math.min(5, Math.max(0.2, result.usage.inputTokens / counted.rawTokens)))
    this.projection.answered(sized, result.usage.inputTokens)
    await recorder.response(input.index, result.usage, result.finish)
    stages.observe('request.after', { ...request, purpose: TURN_PURPOSE, usage: result.usage, finish: result.finish, error: null }, ctx)
    return { finish: result.finish, usage: result.usage, toolCalls: result.toolCalls }
  }

  async complete(input: CompleteInput, ctx: StageContext): Promise<{ text: string; toolCalls: readonly ProviderToolCall[]; usage: Usage; finish: ProviderStreamResult['finish'] }> {
    const provider = this.options.providers.get(ctx.spaceId, input.providerId)
    const texts: string[] = []
    // `Completion.text` 是**回答正文**:思考 / 工具参数是模型的过程,不是答案。小模型(尤其
    // 被当辅助模型用的思考款)会先吐 reasoning 再吐 text,从前这里把两段拼在一起,标题 /
    // 翻译 / 审查就拿到了「我们需要回答……」那类思考。按 part 的种类只收 text。
    const kinds = new Map<number, PartKind>()
    const sink = {
      partStart: (index: number, kind: PartKind) => { kinds.set(index, kind) },
      chunk: (index: number, text: string) => {
        const kind = kinds.get(index) ?? 'text'
        if (kind === 'text') input.onText?.('text', text)
        else if (kind === 'reasoning') input.onText?.('thinking', text)
      },
      partEnd: (index: number, content: string) => { if ((kinds.get(index) ?? 'text') === 'text') texts.push(content) },
    }
    const params = input.params ?? {}
    const result = await provider.streamTurn({ modelId: input.modelId, system: input.system, messages: input.messages, tools: input.tools ?? [], params, signal: input.signal ?? new AbortController().signal, origin: { sessionId: ctx.sessionId === '' ? null : ctx.sessionId, branchId: null, purpose: input.purpose } }, sink)
      .catch((err: unknown) => { throw this.explained(err, ctx.spaceId, input.providerId, input.modelId) })
    this.options.stages.observe('request.after', {
      runId: ctx.runId ?? '', index: -1, providerId: input.providerId, modelId: input.modelId, purpose: input.purpose, params,
      usage: result.usage, finish: result.finish, error: null,
    }, ctx)
    return { text: texts.join(''), toolCalls: result.toolCalls, usage: result.usage, finish: result.finish }
  }

  private explained(err: unknown, spaceId: string, providerId: string, modelId: string): unknown {
    if (!isModelGone(err)) return err
    const vendor = this.options.providers.presentationOf(spaceId, providerId)?.name ?? providerId
    return Object.assign(new Error(`${modelId} 这个模型已经不能用了:${vendor} 说没有这个模型,多半是下线了。请换一个模型再发,输入框旁的模型选择器就能换。`), { name: 'ModelUnavailableError' })
  }
}

function hasStatus(err: unknown): err is Error & { status: number } {
  return typeof (err as { status?: unknown }).status === 'number'
}

function buildBudget(request: RequestBefore, attribution: RequestAttribution | undefined, tokenizer: Tokenizer | null, calibration: number): { budget: RequestBudget; rawTokens: number } {
  const counter = tokenizer ?? CHARS_PER_TOKEN
  const segment = (group: BudgetSegment['group'], name: string, text: string, origin?: string): BudgetSegment => {
    return { group, name, chars: text.length, tokens: Math.ceil(counter.count(text) * calibration), ...(origin === undefined ? {} : { origin }) }
  }
  const systemParts = attribution !== undefined && attribution.system.map((s) => s.text).join('\n\n') === request.system
    ? attribution.system
    : [{ name: 'system', text: request.system }]
  const segments: BudgetSegment[] = systemParts.map((part) => segment('system', part.name, part.text))
  for (const tool of request.tools) segments.push(segment('tools', tool.name, JSON.stringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }), tool.origin))
  const estimated = (name: string, chars: number, raw: number): BudgetSegment => ({ group: 'attachments', name, chars, tokens: Math.ceil(raw * calibration) })
  const history = new Map<string, string[]>()
  const attachments: BudgetSegment[] = []
  for (const message of request.messages) {
    const text = messageText(message.content)
    if (message.role === 'system') segments.push(segment('environment', message.id, text))
    else history.set(message.role, [...(history.get(message.role) ?? []), text])
    for (const part of message.content) {
      for (const media of mediaIn(part)) attachments.push(estimated(media.name, media.data.length, mediaTokensOf(media)))
    }
  }
  for (const [role, texts] of history) segments.push(segment('history', role, texts.join('\n')))
  segments.push(...attachments)
  return {
    rawTokens: countRequestTokens({ system: request.system, systemParts: systemParts.map((part) => part.text), messages: request.messages, tools: request.tools, counter }),
    budget: {
      method: tokenizer?.method ?? FALLBACK_METHOD,
      segments,
      totalChars: segments.reduce((n, s) => n + s.chars, 0),
      totalTokens: segments.reduce((n, s) => n + s.tokens, 0),
      calibration,
    },
  }
}

