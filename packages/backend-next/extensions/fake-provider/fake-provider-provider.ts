import { NO_THINKING, Provider, type ExtensionApi, type ModelInfo, type ProviderCapabilities, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult, type ProviderToolCall, type Tokenizer } from '@onething/backend-next/extension'

type FakeClock = Pick<ExtensionApi['clock'], 'setTimeout'>

export interface FakeScriptedPart {
  readonly kind: 'text' | 'reasoning'
  readonly text: string
  readonly chunkSize?: number
  readonly paceMs?: number
  readonly annotations?: Readonly<Record<string, unknown>>
}

export interface FakeScriptedResponse {
  readonly parts?: readonly FakeScriptedPart[]
  readonly toolCalls?: readonly ProviderToolCall[]
  readonly finish?: ProviderStreamResult['finish']
  readonly usage?: ProviderStreamResult['usage']
  readonly hangUntilAbort?: boolean
  readonly fail?: { readonly name: string; readonly message: string }
}

export type FakeResponder = (request: ProviderStreamRequest) => FakeScriptedResponse | undefined

export class FakeProvider extends Provider {
  readonly id = 'fake'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  readonly requests: ProviderStreamRequest[] = []
  private readonly queue: FakeScriptedResponse[] = []
  private responder: FakeResponder | null = null

  constructor(private readonly clock: FakeClock) {
    super()
  }

  script(responses: readonly FakeScriptedResponse[]): void {
    this.queue.push(...responses)
  }

  /**
   * 按请求决定回答(测试用):返回 `undefined` 的请求照旧走 `script` 队列 / 回显。
   * 并发请求(主回复与辅助模型)用脚本队列排不出确定次序时,用这一口按 system 之类的事实分流。
   */
  respond(responder: FakeResponder | null): void {
    this.responder = responder
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'fake-1', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: NO_THINKING, inputs: { image: false, document: false } },
      { id: 'fake-counted', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 3, output: 6 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'off' }, inputs: { image: true, document: true } },
    ]
  }

  override tokenizer(modelId: string): Tokenizer | null {
    return modelId === 'fake-counted' ? WORD_COUNT : null
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    this.requests.push(request)
    const scripted = this.responder?.(request) ?? this.queue.shift() ?? echoResponse(request)
    if (scripted.fail) {
      const error = new Error(scripted.fail.message)
      error.name = scripted.fail.name
      throw error
    }
    let partIndex = 0
    for (const part of scripted.parts ?? []) {
      sink.partStart(partIndex, part.kind)
      const size = part.chunkSize ?? 4
      for (let offset = 0; offset < part.text.length; offset += size) {
        if (request.signal.aborted) throw abortError()
        sink.chunk(partIndex, part.text.slice(offset, offset + size))
        if (part.paceMs === undefined) await Promise.resolve()
        else await pause(this.clock, part.paceMs, request.signal)
      }
      if (scripted.hangUntilAbort) {
        await new Promise<void>((resolve) => request.signal.addEventListener('abort', () => resolve(), { once: true }))
        throw abortError()
      }
      sink.partEnd(partIndex, part.text, part.annotations)
      partIndex += 1
    }
    const toolCalls = scripted.toolCalls ?? []
    for (const call of toolCalls) {
      sink.partStart(partIndex, 'tool_input', { id: call.id, name: call.name })
      const text = JSON.stringify(call.args)
      for (let offset = 0; offset < text.length; offset += 8) {
        if (request.signal.aborted) throw abortError()
        sink.chunk(partIndex, text.slice(offset, offset + 8))
        await Promise.resolve()
      }
      sink.partEnd(partIndex, text)
      partIndex += 1
    }
    return {
      finish: scripted.finish ?? (toolCalls.length > 0 ? 'tool_calls' : 'stop'),
      usage: scripted.usage ?? { inputTokens: countChars(request), outputTokens: (scripted.parts ?? []).reduce((n, p) => n + p.text.length, 0) },
      toolCalls,
    }
  }
}

function echoResponse(request: ProviderStreamRequest): FakeScriptedResponse {
  const users = request.messages.filter((m) => m.role === 'user')
  const texts = users.map((m) => m.content.filter((p) => p.kind === 'text').map((p) => (p.kind === 'text' ? p.text : '')).join(''))
  const last = texts[texts.length - 1] ?? ''
  const echo: FakeScriptedResponse = { parts: [{ kind: 'text', text: `echo(${texts.length}): ${last}` }] }
  const lines = directiveLines(last)
  if (lines !== null) return lineResponse(lines, request, texts.length) ?? echo
  const directive = parseDirective(last)
  if (directive?.kind === 'fail') return { fail: { name: 'ProviderHttpError', message: directive.message } }
  if (directive?.kind === 'system') return { parts: [{ kind: 'text', text: request.system }] }
  if (directive?.kind === 'hang') return { parts: [{ kind: 'text', text: '我想想……', chunkSize: 2 }], hangUntilAbort: true }
  if (directive?.kind === 'stream') return { parts: [{ kind: 'text', text: STREAM_DIGITS.repeat(Math.ceil(directive.chars / STREAM_DIGITS.length)).slice(0, directive.chars), chunkSize: 1, paceMs: directive.paceMs }] }
  if (directive?.kind === 'cutoff') return cutoffResponse(directive, request)
  const calledAlready = request.messages.some((m) => m.role === 'assistant' && m.content.some((p) => p.kind === 'tool_use'))
  if (directive?.kind === 'tool' && !calledAlready) return { toolCalls: [{ id: `fake-call-${texts.length}`, name: directive.name, args: directive.args }] }
  return echo
}

interface ToolDirective {
  readonly kind: 'tool'
  readonly name: string
  readonly args: unknown
}

interface StreamDirective {
  readonly kind: 'stream'
  readonly chars: number
  readonly paceMs: number
}

interface CutoffDirective {
  readonly kind: 'cutoff'
  readonly chars: number | null
}

const STREAM_DIGITS = '0123456789'

const CUTOFF_THOUGHT = '先把问题拆开,一步一步往下推,'.repeat(4)

function cutoffResponse(directive: CutoffDirective, request: ProviderStreamRequest): FakeScriptedResponse {
  const inputTokens = countChars(request)
  if (directive.chars === null) return { parts: [{ kind: 'reasoning', text: CUTOFF_THOUGHT }], finish: 'length', usage: { inputTokens, outputTokens: CUTOFF_THOUGHT.length, reasoningTokens: CUTOFF_THOUGHT.length } }
  const text = STREAM_DIGITS.repeat(Math.ceil(directive.chars / STREAM_DIGITS.length)).slice(0, directive.chars)
  return { parts: [{ kind: 'text', text }], finish: 'length', usage: { inputTokens, outputTokens: directive.chars } }
}

function parseDirective(text: string): { kind: 'fail'; message: string } | { kind: 'hang' } | { kind: 'system' } | StreamDirective | CutoffDirective | ToolDirective | null {
  const trimmed = text.trim()
  if (trimmed === '!hang') return { kind: 'hang' }
  if (trimmed === '!system') return { kind: 'system' }
  const fail = /^!fail\s+(.+)$/.exec(trimmed)
  if (fail !== null) return { kind: 'fail', message: fail[1] }
  const stream = /^!stream\s+(\d+)\s+(\d+)$/.exec(trimmed)
  if (stream !== null) return { kind: 'stream', chars: Number(stream[1]), paceMs: Number(stream[2]) }
  const cutoff = /^!cutoff\s+(?:(\d+)|thinking)$/.exec(trimmed)
  if (cutoff !== null) return { kind: 'cutoff', chars: cutoff[1] === undefined ? null : Number(cutoff[1]) }
  return toolDirective(trimmed)
}

function directiveLines(text: string): ToolDirective[] | null {
  const lines = text.trim().split('\n').map(toolDirective)
  if (lines.length < 2 || !lines.every((line): line is ToolDirective => line !== null)) return null
  return lines
}

function lineResponse(lines: readonly ToolDirective[], request: ProviderStreamRequest, turn: number): FakeScriptedResponse | null {
  const offered = request.tools.map((tool) => tool.name)
  const wanted = lines.filter((line) => offered.includes(line.name))
  const queue = wanted.length > 0 ? wanted : [lines[0]]
  const lastUser = request.messages.map((m) => m.role).lastIndexOf('user')
  const thisTurn = request.messages.slice(lastUser + 1).flatMap((m) => m.content)
  const called = thisTurn.filter((p) => p.kind === 'tool_use').length
  const next = queue[called]
  if (next !== undefined) return { toolCalls: [{ id: `fake-call-${turn}-${called}`, name: next.name, args: next.args }] }
  const result = thisTurn.filter((p) => p.kind === 'tool_result').at(-1)
  return result?.kind === 'tool_result' ? { parts: [{ kind: 'text', text: result.content }] } : null
}

function toolDirective(text: string): ToolDirective | null {
  const match = /^!tool\s+(\S+)\s+(\{.*\})$/s.exec(text.trim())
  if (match === null) return null
  try {
    return { kind: 'tool', name: match[1], args: JSON.parse(match[2]) }
  } catch {
    return null
  }
}

const WORD_COUNT: Tokenizer = {
  method: 'fake-words',
  count: (text) => text.split(/\s+/).filter((w) => w.length > 0).length,
}

function countChars(request: ProviderStreamRequest): number {
  return request.system.length + request.messages.reduce((n, m) => n + JSON.stringify(m.content).length, 0)
}

function pause(clock: FakeClock, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = (): void => {
      cancel()
      resolve()
    }
    const cancel = clock.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function abortError(): Error {
  const error = new Error('aborted')
  error.name = 'AbortError'
  return error
}
