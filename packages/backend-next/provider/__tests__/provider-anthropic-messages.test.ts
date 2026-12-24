import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ModelMessage } from '@onething/contract/stages'
import { AnthropicMessagesProvider, type ModelInfo, type ProviderSink } from '../provider.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ENCODE_GOLDENS = path.join(here, '../__fixtures__/encode-v1')
const VIEW_GOLDENS = path.join(here, '../../session/__fixtures__/view-v1')
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUg=='
const PDF_BASE64 = 'JVBERi0xLjQKJcOkw7zDtsOf'

class TestProvider extends AnthropicMessagesProvider {
  readonly id = 'test-anthropic'
  catalog(): readonly ModelInfo[] {
    return [
      { id: 'm', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 5 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'switchable', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 5 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'quiet', contextWindow: 1_000_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 5 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'off' }, inputs: { image: true, document: true } },
    ]
  }
}

function sseResponse(events: Array<{ type: string } & Record<string, unknown>>): Response {
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function sinkRecorder() {
  const events: string[] = []
  const sink: ProviderSink = {
    partStart: (i, kind, tool) => events.push(`start ${i} ${kind}${tool ? ` ${tool.name}/${tool.id}` : ''}`),
    chunk: (i, text) => events.push(`chunk ${i} ${text}`),
    partEnd: (i, content, annotations) => events.push(`end ${i} ${content}${annotations ? ` ${JSON.stringify(annotations)}` : ''}`),
  }
  return { events, sink }
}

describe('AnthropicMessagesProvider', () => {
  it('thinking / text / tool_use 三种块各成一个 part;工具参数的 partial_json 边到边发;用量从 message_start 与 message_delta 读、三段输入(没走缓存、命中、写入)加起来才是 inputTokens,命中记 cachedInputTokens、写入记 cacheWriteInputTokens;请求体:system 顶层、system 角色消息并进 user、工具结果是 user 的 tool_result 块、相邻同角色合并', async () => {
    const seen: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k', fetch: async (url, init) => {
      seen.push({ url: String(url), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: JSON.parse(String(init?.body)) })
      return sseResponse([
        { type: 'message_start', message: { usage: { input_tokens: 25, cache_read_input_tokens: 10, cache_creation_input_tokens: 5, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '想一' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '想' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '答' } },
        { type: 'content_block_stop', index: 1 },
        { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read', input: {} } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"pa' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'th":"a.ts"}' } },
        { type: 'content_block_stop', index: 2 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { input_tokens: null, cache_read_input_tokens: 10, output_tokens: 7 } },
        { type: 'message_stop' },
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
    expect(events).toEqual(['start 0 reasoning', 'chunk 0 想一', 'chunk 0 想', 'end 0 想一想 {"signature":"sig"}', 'start 1 text', 'chunk 1 答', 'end 1 答', 'start 2 tool_input read/toolu_1', 'chunk 2 {"pa', 'chunk 2 th":"a.ts"}', 'end 2 {"path":"a.ts"}'])
    expect(result).toEqual({ finish: 'tool_calls', usage: { inputTokens: 40, outputTokens: 7, cachedInputTokens: 10, cacheWriteInputTokens: 5 }, toolCalls: [{ id: 'toolu_1', name: 'read', args: { path: 'a.ts' } }] })
    expect(seen[0].url).toBe('https://example.test/v1/messages')
    expect([seen[0].headers.get('x-api-key'), seen[0].headers.get('anthropic-version')]).toEqual(['k', '2023-06-01'])
    expect(seen[0].body).toMatchObject({ model: 'm', max_tokens: 128_000, system: 'sys', temperature: 0.2, stream: true })
    expect(seen[0].body.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(seen[0].body.output_config).toBeUndefined()
    expect(seen[0].body.tools).toEqual([{ name: 'read', description: 'd', input_schema: { type: 'object' } }])
    expect(seen[0].body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '读' }, { type: 'text', text: '<system-reminder>\nworkdir: /w\n</system-reminder>' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c0', name: 'read', input: { path: 'x' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c0', content: 'ok', is_error: false }] },
    ])
  })

  it('编码:一条助手消息里文字、工具调用、工具结果交替,展开成 assistant 块与 user 的 tool_result 块交替', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k' })
    const body = provider.encode({ modelId: 'm', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '读两个' }] },
      { id: 'a', role: 'assistant', content: [
        { kind: 'text', text: '先读 a' }, { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'a' } }, { kind: 'tool_result', toolUseId: 'c1', content: 'A', isError: false },
        { kind: 'tool_use', id: 'c2', name: 'read', input: { path: 'b' } }, { kind: 'tool_result', toolUseId: 'c2', content: 'B', isError: true },
        { kind: 'text', text: '都读完了' },
      ] },
    ] })
    expect(body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '读两个' }] },
      { role: 'assistant', content: [{ type: 'text', text: '先读 a' }, { type: 'tool_use', id: 'c1', name: 'read', input: { path: 'a' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'A', is_error: false }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c2', name: 'read', input: { path: 'b' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c2', content: 'B', is_error: true }] },
      { role: 'assistant', content: [{ type: 'text', text: '都读完了' }] },
    ])
  })

  it('编码:工具结果带图或 PDF 时 content 是文字块加图片块、文件块,都没有时仍是一串文字', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k' })
    const body = provider.encode({ modelId: 'm', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'a', role: 'assistant', content: [
        { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'a.png' } }, { kind: 'tool_result', toolUseId: 'c1', content: '图片 a.png', isError: false, media: [{ kind: 'image', mime: 'image/png', name: 'a.png', data: 'QUJD' }, { kind: 'document', mime: 'application/pdf', name: 'b.pdf', data: 'UERG' }] },
      ] },
    ] })
    expect(body.messages).toContainEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', is_error: false, content: [
      { type: 'text', text: '图片 a.png' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'UERG' }, title: 'b.pdf' },
    ] }] })
  })

  it('编码:一次回答里同时调了两个工具(两个调用在前、两份结果在后):一条 assistant 带两个 tool_use,紧跟一条 user 带两份 tool_result', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k' })
    const body = provider.encode({ modelId: 'm', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '读两个' }] },
      { id: 'a', role: 'assistant', content: [
        { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'a' } }, { kind: 'tool_use', id: 'c2', name: 'read', input: { path: 'b' } },
        { kind: 'tool_result', toolUseId: 'c1', content: 'A', isError: false }, { kind: 'tool_result', toolUseId: 'c2', content: 'B', isError: false },
      ] },
    ] })
    expect(body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '读两个' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'read', input: { path: 'a' } }, { type: 'tool_use', id: 'c2', name: 'read', input: { path: 'b' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'A', is_error: false }, { type: 'tool_result', tool_use_id: 'c2', content: 'B', is_error: false }] },
    ])
  })

  it('编码:工具面为空时请求体不带 tools 字段;有工具才带', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k' })
    const base = { modelId: 'm', system: '', params: {}, signal: new AbortController().signal, messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: 'x' }] }] }
    expect(provider.encode({ ...base, tools: [] })).not.toHaveProperty('tools')
    expect(provider.encode({ ...base, tools: [{ name: 'read', description: 'd', inputSchema: { type: 'object' }, origin: 'core' }] }).tools).toEqual([{ name: 'read', description: 'd', input_schema: { type: 'object' } }])
  })

  it('编码:只有文本段的用户消息照旧是 text 块;basic-turn 的消息列表与改前的金样逐字节相同', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k' })
    const view = JSON.parse(readFileSync(path.join(VIEW_GOLDENS, 'basic-turn.view.json'), 'utf8')) as ModelMessage[]
    const golden = JSON.parse(readFileSync(path.join(ENCODE_GOLDENS, 'basic-turn.anthropic.json'), 'utf8')) as { messages: unknown[] }
    const body = provider.encode({ modelId: 'm', system: 'sys', tools: [], params: {}, signal: new AbortController().signal, messages: view })
    expect(JSON.stringify(body.messages)).toBe(JSON.stringify(golden.messages))
  })

  it('编码:用户消息带图片、PDF 与文本三段时编成 image / document / text 三块,顺序照段的顺序;两种字节块都是 base64 source,document 的 title 是附件名', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k' })
    const body = provider.encode({ modelId: 'm', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'u', role: 'user', content: [
        { kind: 'image', mime: 'image/png', name: 'shot.png', data: PNG_BASE64 },
        { kind: 'document', mime: 'application/pdf', name: '报告.pdf', data: PDF_BASE64 },
        { kind: 'text', text: '看看这两个' },
      ] },
    ] })
    expect(body.messages).toEqual([{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_BASE64 } },
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF_BASE64 }, title: '报告.pdf' },
      { type: 'text', text: '看看这两个' },
    ] }])
  })

  it('编码:占位行「这个模型看不了」是普通文本段,原样编成 text 块', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k' })
    const body = provider.encode({ modelId: 'm', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '[图片 shot.png,这个模型看不了]\n' }, { kind: 'text', text: '看看' }] },
    ] })
    expect(body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: '[图片 shot.png,这个模型看不了]\n' }, { type: 'text', text: '看看' }] }])
  })

  it('编码:助手消息里的 image 字节段(助手产的图解析后就是它)不发,也不抛;system 角色消息里的字节段也不发', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k' })
    const body = provider.encode({ modelId: 'm', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [
      { id: 's', role: 'system', content: [{ kind: 'text', text: '环境' }, { kind: 'image', mime: 'image/png', name: 'env.png', data: PNG_BASE64 }] },
      { id: 'a', role: 'assistant', content: [
        { kind: 'text', text: '画好了' },
        { kind: 'image', mime: 'image/png', name: 'out.png', data: PNG_BASE64 },
      ] },
    ] })
    expect(body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '环境' }] },
      { role: 'assistant', content: [{ type: 'text', text: '画好了' }] },
    ])
  })

  it('思考档位:常开的模型要 off 就夹到最低档;可关的模型 off 写 disabled;不给档位时缺省会想的只要摘要不定 effort、缺省不想的什么都不发;带 signature 的思考块原样传回', async () => {
    const bodies: Record<string, unknown>[] = []
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k', fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return sseResponse([{ type: 'message_start', message: { usage: { input_tokens: 1, output_tokens: 0 } } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }, { type: 'message_stop' }])
    } })
    const messages = [
      { id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: '想' }] },
      { id: 'a', role: 'assistant' as const, content: [{ kind: 'reasoning' as const, text: '想过了', signature: 'sig' }, { kind: 'reasoning' as const, text: '没签名的不传' }, { kind: 'text' as const, text: '答' }] },
      { id: 'u2', role: 'user' as const, content: [{ kind: 'text' as const, text: '再' }] },
    ]
    const base = { system: '', tools: [], signal: new AbortController().signal, messages }
    await provider.streamTurn({ ...base, modelId: 'm', params: { thinking: 'off' } }, sinkRecorder().sink)
    await provider.streamTurn({ ...base, modelId: 'switchable', params: { thinking: 'off' } }, sinkRecorder().sink)
    await provider.streamTurn({ ...base, modelId: 'switchable', params: { thinking: 'high' } }, sinkRecorder().sink)
    await provider.streamTurn({ ...base, modelId: 'switchable', params: {} }, sinkRecorder().sink)
    await provider.streamTurn({ ...base, modelId: 'quiet', params: {} }, sinkRecorder().sink)
    expect(bodies.map((b) => [b.thinking, b.output_config])).toEqual([
      [{ type: 'adaptive', display: 'summarized' }, { effort: 'low' }],
      [{ type: 'disabled' }, undefined],
      [{ type: 'adaptive', display: 'summarized' }, { effort: 'high' }],
      [{ type: 'adaptive', display: 'summarized' }, undefined],
      [undefined, undefined],
    ])
    expect((bodies[0].messages as Array<{ role: string; content: unknown[] }>)[1]).toEqual({ role: 'assistant', content: [{ type: 'thinking', thinking: '想过了', signature: 'sig' }, { type: 'text', text: '答' }] })
  })

  it('max_tokens 优先用 params,模型不认识时用常数;stop_reason max_tokens 算 length;非 2xx 抛 ProviderHttpError;流里的 error 事件也抛', async () => {
    const bodies: Record<string, unknown>[] = []
    const provider = new TestProvider({ baseUrl: 'https://example.test/', apiKey: 'k', fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return sseResponse([
        { type: 'message_start', message: { usage: { input_tokens: 3, output_tokens: 0 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '半截' } },
        { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 2 } },
      ])
    } })
    const { events, sink } = sinkRecorder()
    const result = await provider.streamTurn({ modelId: 'unknown', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: { maxTokens: 50 }, signal: new AbortController().signal }, sink)
    expect(bodies[0]?.max_tokens).toBe(50)
    expect(result).toEqual({ finish: 'length', usage: { inputTokens: 3, outputTokens: 2 }, toolCalls: [] })
    expect(events).toEqual(['start 0 text', 'chunk 0 半截', 'end 0 半截'])
    await provider.streamTurn({ modelId: 'unknown', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, sinkRecorder().sink)
    expect(bodies[1]?.max_tokens).toBe(8_192)

    const failing = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k', fetch: async () => new Response('{"error":"nope"}', { status: 401 }) })
    await expect(failing.streamTurn({ modelId: 'm', system: '', messages: [], tools: [], params: {}, signal: new AbortController().signal }, sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
    const erroring = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k', fetch: async () => sseResponse([{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]) })
    await expect(erroring.streamTurn({ modelId: 'm', system: '', messages: [], tools: [], params: {}, signal: new AbortController().signal }, sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', message: expect.stringContaining('overloaded_error') })
  })
  it('中止:流到一半中止抛 AbortError;已经 content_block_stop 的块照常收尾,半截块不收尾(由调用方记成 truncated),也不报 stop', async () => {
    const controller = new AbortController()
    const frames = [
      { type: 'message_start', message: { usage: { input_tokens: 5, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '完整' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '半' } },
    ]
    const provider = new TestProvider({ baseUrl: 'https://example.test', apiKey: 'k', fetch: async (_url, init) => {
      const signal = init?.signal
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new TextEncoder().encode(frames.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')))
          signal?.addEventListener('abort', () => stream.error(new DOMException('aborted', 'AbortError')))
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    } })
    const { events, sink } = sinkRecorder()
    const abortingSink: ProviderSink = { ...sink, chunk: (i, text) => { sink.chunk(i, text); if (text === '半') controller.abort() } }
    await expect(provider.streamTurn({ modelId: 'm', system: '', messages: [], tools: [], params: {}, signal: controller.signal }, abortingSink)).rejects.toMatchObject({ name: 'AbortError' })
    expect(events).toEqual(['start 0 text', 'chunk 0 完整', 'end 0 完整', 'start 1 text', 'chunk 1 半'])
  })
})

describe('AnthropicMessagesProvider 的模型列表', () => {
  it('GET /v1/models(带 x-api-key、limit 1000):厂商给的 max_input_tokens / max_tokens 当上下文与输出上限', async () => {
    const seen: string[] = []
    const provider = new TestProvider({ baseUrl: 'http://anthropic.invalid', apiKey: 'sk-ant', maxRetries: 0, fetch: async (url, init) => {
      seen.push(`${String(url)} ${new Headers(init?.headers).get('x-api-key')}`)
      return new Response(JSON.stringify({ data: [{ id: 'm', max_input_tokens: 1_000_000, max_tokens: 64_000 }, { id: 'claude-next' }], has_more: false, first_id: 'm', last_id: 'claude-next' }), { status: 200, headers: { 'content-type': 'application/json' } })
    } })
    expect(await provider.listModels(new AbortController().signal)).toEqual([{ id: 'm', contextWindow: 1_000_000, maxOutputTokens: 64_000 }, { id: 'claude-next' }])
    expect(seen[0]).toMatch(/^http:\/\/anthropic\.invalid\/v1\/models\?limit=1000 sk-ant$/)
  })
})
