import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ModelMessage } from '@onething/contract/stages'
import { OpenAIChatProvider, ProviderHttpError, type ModelInfo, type ProviderSink, type ReasoningReplay } from '../provider.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ENCODE_GOLDENS = path.join(here, '../__fixtures__/encode-v1')
const VIEW_GOLDENS = path.join(here, '../../session/__fixtures__/view-v1')
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUg=='
const PDF_BASE64 = 'JVBERi0xLjQKJcOkw7zDtsOf'

class TestProvider extends OpenAIChatProvider {
  readonly id = 'test-openai'
  catalog(): readonly ModelInfo[] {
    return [
      { id: 'thinker', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 8 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'plain', contextWindow: 128_000, maxOutputTokens: 16_000, pricePerMillionTokens: { input: 1, output: 2 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } },
    ]
  }
}

function sseResponse(events: unknown[]): Response {
  const body = events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function sinkRecorder() {
  const events: string[] = []
  const sink: ProviderSink = {
    partStart: (i, kind, tool) => events.push(`start ${i} ${kind}${tool ? ` ${tool.name}/${tool.id}` : ''}`),
    chunk: (i, text) => events.push(`chunk ${i} ${text}`),
    partEnd: (i, content) => events.push(`end ${i} ${content}`),
  }
  return { events, sink }
}

describe('OpenAIChatProvider', () => {
  it('思考块与文本块分开成两个 part;工具调用的参数跨多个 delta 拼起来并作为 tool_input 块边到边发;用量从最后一帧读', async () => {
    const seen: Array<{ url: string; body: Record<string, unknown> }> = []
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async (url, init) => {
      seen.push({ url: String(url), body: JSON.parse(String(init?.body)) })
      return sseResponse([
        { choices: [{ delta: { reasoning_content: '想一' } }] },
        { choices: [{ delta: { reasoning_content: '想' } }] },
        { choices: [{ delta: { content: '答' } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'read', arguments: '{"pa' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.ts"}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        { choices: [], usage: { prompt_tokens: 12, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 4 } } },
        '[DONE]',
      ])
    } })
    const { events, sink } = sinkRecorder()
    const result = await provider.streamTurn({
      modelId: 'm', system: 'sys', params: { temperature: 0.2 }, signal: new AbortController().signal,
      tools: [{ name: 'read', description: 'd', inputSchema: { type: 'object' }, origin: 'core' }],
      messages: [
        { id: 'u', role: 'user', content: [{ kind: 'text', text: '读' }] },
        { id: 's', role: 'system', content: [{ kind: 'text', text: '<system-reminder>\nworkdir: /w\n</system-reminder>' }] },
        { id: 'a', role: 'assistant', content: [{ kind: 'tool_use', id: 'c0', name: 'read', input: { path: 'x' } }, { kind: 'tool_result', toolUseId: 'c0', content: 'ok', isError: false }] },
      ],
    }, sink)
    expect(events).toEqual(['start 0 reasoning', 'chunk 0 想一', 'chunk 0 想', 'end 0 想一想', 'start 1 text', 'chunk 1 答', 'end 1 答', 'start 2 tool_input read/call_1', 'chunk 2 {"pa', 'chunk 2 th":"a.ts"}', 'end 2 {"path":"a.ts"}'])
    expect(result).toEqual({ finish: 'tool_calls', usage: { inputTokens: 12, outputTokens: 7, cachedInputTokens: 4 }, toolCalls: [{ id: 'call_1', name: 'read', args: { path: 'a.ts' } }] })
    expect(seen[0].url).toBe('https://example.test/v1/chat/completions')
    expect(seen[0].body.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: '读' },
      { role: 'system', content: '<system-reminder>\nworkdir: /w\n</system-reminder>' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c0', type: 'function', function: { name: 'read', arguments: '{"path":"x"}' } }] },
      { role: 'tool', tool_call_id: 'c0', content: 'ok' },
    ])
    expect(seen[0].body.temperature).toBe(0.2)
    expect(seen[0].body.stream_options).toEqual({ include_usage: true })
  })

  it('编码:一条助手消息里文字、工具调用、工具结果、再文字交替,展开成 assistant / tool / assistant 的次序', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const body = provider.encode({ modelId: 'plain', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '读两个' }] },
      { id: 'a', role: 'assistant', content: [
        { kind: 'text', text: '先读 a' }, { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'a' } }, { kind: 'tool_result', toolUseId: 'c1', content: 'A', isError: false },
        { kind: 'tool_use', id: 'c2', name: 'read', input: { path: 'b' } }, { kind: 'tool_result', toolUseId: 'c2', content: 'B', isError: true },
        { kind: 'text', text: '都读完了' },
      ] },
    ] })
    expect(body.messages).toEqual([
      { role: 'user', content: '读两个' },
      { role: 'assistant', content: '先读 a', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'A' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read', arguments: '{"path":"b"}' } }] },
      { role: 'tool', tool_call_id: 'c2', content: 'B' },
      { role: 'assistant', content: '都读完了' },
    ])
  })

  it('编码:tool 消息只放文字,图片与 PDF 在同一批 tool 消息之后、下一条助手消息之前补一条 user 消息', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const image = (name: string) => ({ kind: 'image' as const, mime: 'image/png', name, data: 'QUJD' })
    const body = provider.encode({ modelId: 'plain', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'a', role: 'assistant', content: [
        { kind: 'tool_use', id: 'c1', name: 'read', input: {} }, { kind: 'tool_use', id: 'c2', name: 'read', input: {} },
        { kind: 'tool_result', toolUseId: 'c1', content: 'A', isError: false, media: [image('a.png')] }, { kind: 'tool_result', toolUseId: 'c2', content: 'B', isError: false, media: [image('b.png')] },
        { kind: 'tool_use', id: 'c3', name: 'read', input: {} }, { kind: 'tool_result', toolUseId: 'c3', content: 'C', isError: false, media: [{ kind: 'document', mime: 'application/pdf', name: 'b.pdf', data: 'UERG' }] },
      ] },
    ] })
    const shown = { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }
    const messages = body.messages as { role: string; content: unknown }[]
    expect(messages.map(({ role }) => role)).toEqual(['assistant', 'tool', 'tool', 'user', 'assistant', 'tool', 'user'])
    expect(messages[1].content).toBe('A')
    expect(messages[3].content).toEqual([{ type: 'text', text: '上面工具结果里的文件:a.png、b.png' }, shown, shown])
    expect(messages[6].content).toEqual([{ type: 'text', text: '上面工具结果里的文件:b.pdf' }, { type: 'file', file: { filename: 'b.pdf', file_data: 'data:application/pdf;base64,UERG' } }])
  })

  it('编码:工具面为空时请求体不带 tools 字段;有工具才带', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const base = { modelId: 'plain', system: '', params: {}, signal: new AbortController().signal, messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }] }
    expect(provider.encode({ ...base, tools: [] })).not.toHaveProperty('tools')
    expect(provider.encode({ ...base, tools: [{ name: 'read', description: 'd', inputSchema: { type: 'object' }, origin: 'core' }] }).tools).toEqual([{ type: 'function', function: { name: 'read', description: 'd', parameters: { type: 'object' } } }])
  })

  it('编码:只有文本段的用户消息 content 照旧是一个字符串;basic-turn 的消息列表与改前的金样逐字节相同', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const view = JSON.parse(readFileSync(path.join(VIEW_GOLDENS, 'basic-turn.view.json'), 'utf8')) as ModelMessage[]
    const golden = JSON.parse(readFileSync(path.join(ENCODE_GOLDENS, 'basic-turn.openai.json'), 'utf8')) as { messages: { role: string; content: unknown }[] }
    const body = provider.encode({ modelId: 'm', system: 'sys', tools: [], params: {}, signal: new AbortController().signal, messages: view })
    expect(JSON.stringify(body.messages)).toBe(JSON.stringify(golden.messages))
    expect(golden.messages.filter((m) => m.role === 'user').map((m) => typeof m.content)).toEqual(['string'])
  })

  it('编码:用户消息带图片、PDF 与文本三段时 content 是数组三块,顺序照段的顺序;图片是 image_url 的 data URL,PDF 是 file 块带文件名与 data URL', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const body = provider.encode({ modelId: 'thinker', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'u', role: 'user', content: [
        { kind: 'image', mime: 'image/png', name: 'shot.png', data: PNG_BASE64 },
        { kind: 'document', mime: 'application/pdf', name: '报告.pdf', data: PDF_BASE64 },
        { kind: 'text', text: '看看这两个' },
      ] },
    ] })
    expect(body.messages).toEqual([{ role: 'user', content: [
      { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_BASE64}` } },
      { type: 'file', file: { filename: '报告.pdf', file_data: `data:application/pdf;base64,${PDF_BASE64}` } },
      { type: 'text', text: '看看这两个' },
    ] }])
  })

  it('编码:占位行「这个模型看不了」是普通文本段,和用户的话拼成一个字符串', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const body = provider.encode({ modelId: 'plain', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '[图片 shot.png,这个模型看不了]\n' }, { kind: 'text', text: '看看' }] },
    ] })
    expect(body.messages).toEqual([{ role: 'user', content: '[图片 shot.png,这个模型看不了]\n看看' }])
  })

  it('编码:助手消息里的 image 字节段(助手产的图解析后就是它)不发,也不抛;system 角色消息里的字节段也不发', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const body = provider.encode({ modelId: 'thinker', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 's', role: 'system', content: [{ kind: 'text', text: '环境' }, { kind: 'image', mime: 'image/png', name: 'env.png', data: PNG_BASE64 }] },
      { id: 'a', role: 'assistant', content: [
        { kind: 'text', text: '画好了' },
        { kind: 'image', mime: 'image/png', name: 'out.png', data: PNG_BASE64 },
      ] },
    ] })
    expect(body.messages).toEqual([{ role: 'system', content: '环境' }, { role: 'assistant', content: '画好了' }])
  })

  it('思考档位:声明了档位的模型按 reasoning_effort 发,要 off 夹到最低档;只有一档的模型什么都不发;模型不认识的照用户给的发', async () => {
    const bodies: Record<string, unknown>[] = []
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return sseResponse([{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]'])
    } })
    const base = { system: '', tools: [], signal: new AbortController().signal, messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }] }
    await provider.streamTurn({ ...base, modelId: 'thinker', params: { thinking: 'high' } }, sinkRecorder().sink)
    await provider.streamTurn({ ...base, modelId: 'thinker', params: { thinking: 'off' } }, sinkRecorder().sink)
    await provider.streamTurn({ ...base, modelId: 'thinker', params: {} }, sinkRecorder().sink)
    await provider.streamTurn({ ...base, modelId: 'plain', params: { thinking: 'high' } }, sinkRecorder().sink)
    await provider.streamTurn({ ...base, modelId: 'unknown', params: { thinking: 'low' } }, sinkRecorder().sink)
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['high', 'low', undefined, undefined, 'low'])
  })

  it('非 2xx 抛 ProviderHttpError,带状态码;钥匙为空不出网直接 401,也不去读环境变量', async () => {
    let fetched = 0
    const keyless = new TestProvider({ baseUrl: 'https://example.test', apiKey: '', fetch: async () => { fetched += 1; return new Response('', { status: 200 }) } })
    await expect(keyless.streamTurn({ modelId: 'm', system: '', messages: [], tools: [], params: {}, signal: new AbortController().signal }, sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
    expect(fetched).toBe(0)
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k', fetch: async () => new Response('nope', { status: 401 }) })
    await expect(provider.streamTurn({ modelId: 'm', system: '', messages: [], tools: [], params: {}, signal: new AbortController().signal }, sinkRecorder().sink))
      .rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
  })
  it('中止:流到一半中止抛 AbortError,不替半截块收尾(由调用方记成 truncated),也不报 stop', async () => {
    const controller = new AbortController()
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async (_url, init) => {
      const signal = init?.signal
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: '半' } }] })}\n\n`))
          signal?.addEventListener('abort', () => stream.error(new DOMException('aborted', 'AbortError')))
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    } })
    const { events, sink } = sinkRecorder()
    const abortingSink: ProviderSink = { ...sink, chunk: (i, text) => { sink.chunk(i, text); controller.abort() } }
    await expect(provider.streamTurn({ modelId: 'plain', system: '', messages: [], tools: [], params: {}, signal: controller.signal }, abortingSink)).rejects.toMatchObject({ name: 'AbortError' })
    expect(events).toEqual(['start 0 text', 'chunk 0 半'])
  })
})

class ReplayingProvider extends TestProvider {
  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}

class ReplayingAllProvider extends TestProvider {
  protected override reasoningReplay(): ReasoningReplay {
    return 'all'
  }
}

class RenamedReasoningProvider extends TestProvider {
  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return typeof delta.reasoning === 'string' ? delta.reasoning : null
  }
}

describe('OpenAIChatProvider 给服务商子类留的三个钩子', () => {
  const history: ModelMessage[] = [
    { id: 'u1', role: 'user', content: [{ kind: 'text', text: '一' }] },
    { id: 'a1', role: 'assistant', content: [{ kind: 'reasoning', text: '上一轮想的' }, { kind: 'text', text: '上一轮答的' }] },
    { id: 'u2', role: 'user', content: [{ kind: 'text', text: '二' }] },
    { id: 'a2', role: 'assistant', content: [{ kind: 'reasoning', text: '这一轮想的' }, { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'x' } }, { kind: 'tool_result', toolUseId: 'c1', content: 'ok', isError: false }] },
    { id: 'a3', role: 'assistant', content: [{ kind: 'reasoning', text: '再想' }, { kind: 'text', text: '半截' }] },
  ]
  const request = { modelId: 'm', system: '', params: {}, signal: new AbortController().signal, tools: [] as const, messages: history }

  it('reasoningReplay 缺省 none:助手的思考段一律不编进历史;turn 只给最后一条用户消息之后的助手消息带 reasoning_content(本轮的工具循环要它,上一轮的不带);all 每一轮都带(保留式思考的服务商要)', () => {
    const plain = new TestProvider({ baseUrl: 'https://x', apiKey: 'k' }).encode(request).messages as Array<Record<string, unknown>>
    expect(plain.some((message) => 'reasoning_content' in message)).toBe(false)
    const replayed = new ReplayingProvider({ baseUrl: 'https://x', apiKey: 'k' }).encode(request).messages as Array<Record<string, unknown>>
    const assistants = replayed.filter((message) => message.role === 'assistant')
    expect(assistants.map((message) => message.reasoning_content ?? null)).toEqual([null, '这一轮想的', '再想'])
    expect(assistants[1]).toMatchObject({ content: null, tool_calls: [{ id: 'c1' }] })
    const all = new ReplayingAllProvider({ baseUrl: 'https://x', apiKey: 'k' }).encode(request).messages as Array<Record<string, unknown>>
    expect(all.filter((message) => message.role === 'assistant').map((message) => message.reasoning_content)).toEqual(['上一轮想的', '这一轮想的', '再想'])
  })

  it('reasoningDelta 缺省读 delta.reasoning_content;子类换成读 delta.reasoning 后思考块照样上屏', async () => {
    const stream = () => sseResponse([{ choices: [{ delta: { reasoning: '想' } }] }, { choices: [{ delta: { content: '答' }, finish_reason: 'stop' }] }, '[DONE]'])
    const plain = sinkRecorder()
    await new TestProvider({ baseUrl: 'https://x', apiKey: 'k', fetch: async () => stream() }).streamTurn({ ...request, messages: history.slice(0, 1) }, plain.sink)
    expect(plain.events).toEqual(['start 0 text', 'chunk 0 答', 'end 0 答'])
    const renamed = sinkRecorder()
    await new RenamedReasoningProvider({ baseUrl: 'https://x', apiKey: 'k', fetch: async () => stream() }).streamTurn({ ...request, messages: history.slice(0, 1) }, renamed.sink)
    expect(renamed.events).toEqual(['start 0 reasoning', 'chunk 0 想', 'end 0 想', 'start 1 text', 'chunk 1 答', 'end 1 答'])
  })

  it('defaultHeaders 原样进每个请求的请求头', async () => {
    const seen: string[] = []
    const provider = new TestProvider({ baseUrl: 'https://x', apiKey: 'k', defaultHeaders: { 'HTTP-Referer': 'https://onething.app', 'X-Title': 'onething' }, fetch: async (_url, init) => {
      const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
      seen.push(`${headers.get('http-referer')} ${headers.get('x-title')} ${headers.get('authorization')}`)
      return sseResponse([{ choices: [{ delta: { content: '答' }, finish_reason: 'stop' }] }, '[DONE]'])
    } })
    await provider.streamTurn({ ...request, messages: history.slice(0, 1) }, sinkRecorder().sink)
    expect(seen).toEqual(['https://onething.app onething Bearer k'])
  })
})

describe('OpenAIChatProvider 的钥匙来源(ApiKeySource)', () => {
  const ask = { modelId: 'm', system: '', params: {}, signal: new AbortController().signal, tools: [] as const, messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: '问' }] }] as ModelMessage[] }
  const okStream = () => sseResponse([{ choices: [{ delta: { content: '答' }, finish_reason: 'stop' }] }, '[DONE]'])

  it('发请求前先取钥匙、每次请求用最新那把;服务端答 401 时调一次 rejected() 再照旧抛 ProviderHttpError 401,不自动重试', async () => {
    const keys = ['tok-1', 'tok-2', 'tok-3']
    const calls: string[] = []
    const source = { current: async () => { calls.push('current'); return keys[calls.filter((c) => c === 'current').length - 1] }, rejected: () => { calls.push('rejected') } }
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: source, fetch: async (_url, init) => {
      const authorization = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]).get('authorization') ?? ''
      calls.push(`fetch ${authorization}`)
      return authorization === 'Bearer tok-3' ? new Response(JSON.stringify({ error: { message: 'token expired' } }), { status: 401, headers: { 'content-type': 'application/json' } }) : okStream()
    } })
    await provider.streamTurn(ask, sinkRecorder().sink)
    await provider.streamTurn(ask, sinkRecorder().sink)
    const failure = await provider.streamTurn(ask, sinkRecorder().sink).then(() => null, (err: unknown) => err)
    expect(failure).toBeInstanceOf(ProviderHttpError)
    expect(failure).toMatchObject({ status: 401, providerId: 'test-openai' })
    expect(calls).toEqual(['current', 'fetch Bearer tok-1', 'current', 'fetch Bearer tok-2', 'current', 'fetch Bearer tok-3', 'rejected'])
  })

  it('来源抛的 ProviderHttpError 原样冒出去,一个请求都不发;别的状态码不调 rejected()', async () => {
    const notSignedIn = new ProviderHttpError('test-openai', 401, '没有登录这家服务商')
    const fetched: string[] = []
    const failing = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: { current: async () => { throw notSignedIn }, rejected: () => { fetched.push('rejected') } }, fetch: async (url) => { fetched.push(String(url)); return okStream() } })
    expect(await failing.streamTurn(ask, sinkRecorder().sink).then(() => null, (err: unknown) => err)).toBe(notSignedIn)
    const rejected: string[] = []
    const overloaded = new TestProvider({ baseUrl: 'https://example.test/v1', maxRetries: 0, apiKey: { current: async () => 'tok', rejected: () => { rejected.push('rejected') } }, fetch: async () => new Response('{}', { status: 500 }) })
    expect(await overloaded.streamTurn(ask, sinkRecorder().sink).then(() => null, (err: unknown) => err)).toMatchObject({ status: 500 })
    expect([...fetched, ...rejected]).toEqual([])
  })
})

class ListingProbe extends OpenAIChatProvider {
  readonly id = 'listing-probe'
  override readonly notForChat = [/embedding/]

  constructor(apiKey: string, fetchImpl: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://official.invalid/v1', baseUrlOverride, apiKey, maxRetries: 0, fetch: fetchImpl })
  }

  catalog(): readonly ModelInfo[] {
    return [
      { id: 'thinker', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 8 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'retired', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 1, output: 1 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } },
    ]
  }
}

describe('OpenAIChatProvider 的模型列表', () => {
  it('GET <地址>/models 带 Bearer 钥匙;填了服务地址就打到那个地址;listingKey 随钥匙与地址变', async () => {
    const seen: Array<{ url: string; authorization: string | null; method: string }> = []
    const capture: typeof fetch = async (url, init) => {
      seen.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization'), method: init?.method ?? 'GET' })
      return new Response(JSON.stringify({ object: 'list', data: [{ id: 'thinker' }] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const official = new ListingProbe('sk-a', capture)
    const relayed = new ListingProbe('sk-a', capture, 'http://relay.invalid/openai/v1')
    await official.listModels(new AbortController().signal)
    await relayed.listModels(new AbortController().signal)
    expect(seen).toEqual([
      { url: 'https://official.invalid/v1/models', authorization: 'Bearer sk-a', method: 'GET' },
      { url: 'http://relay.invalid/openai/v1/models', authorization: 'Bearer sk-a', method: 'GET' },
    ])
    expect(relayed.endpoint).toEqual({ official: 'https://official.invalid/v1', current: 'http://relay.invalid/openai/v1' })
    expect(new Set([official.listingKey(), relayed.listingKey(), new ListingProbe('sk-b', capture).listingKey()]).size).toBe(3)
    expect(new ListingProbe('sk-a', capture).listingKey()).toBe(official.listingKey())
  })

  it('没有钥匙:keyMissing 为真,listModels 当场 401 不出网;厂商答错交出 ProviderHttpError 带状态码', async () => {
    let calls = 0
    const keyless = new ListingProbe('', async () => { calls += 1; return new Response('{}') })
    expect(keyless.keyMissing()).toBe(true)
    await expect(keyless.listModels(new AbortController().signal)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
    expect(calls).toBe(0)
    const refusing = new ListingProbe('sk-x', async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 403, headers: { 'content-type': 'application/json' } }))
    await expect(refusing.listModels(new AbortController().signal)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 403 })
  })

  it('列表里每一条读出 id 与厂商给的上下文(context_length / context_window / max_model_len)和输出上限(max_completion_tokens 这类);没有 id 的丢掉;notForChat 是这一家自己声明的规则,协议类不滤', async () => {
    const provider = new ListingProbe('sk-a', async () => new Response(JSON.stringify({ data: [
      { id: 'thinker', context_length: 1_000_000 },
      { id: 'brand-new', max_model_len: 32_000, max_completion_tokens: 4_000 },
      { id: 'text-embedding-3' },
      { object: 'model' },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    expect(await provider.listModels(new AbortController().signal)).toEqual([
      { id: 'thinker', contextWindow: 1_000_000 },
      { id: 'brand-new', contextWindow: 32_000, maxOutputTokens: 4_000 },
      { id: 'text-embedding-3' },
    ])
    expect(provider.notForChat).toEqual([/embedding/])
    expect(provider.adoptModelList([{ ...provider.catalog()[0]!, contextWindow: 5 }])).toBe(true)
    expect(provider.models().map((model) => [model.id, model.contextWindow])).toEqual([['thinker', 5]])
    expect(provider.adoptModelList([])).toBe(false)
    expect(provider.models().map((model) => model.id)).toEqual(['thinker', 'retired'])
  })
})
