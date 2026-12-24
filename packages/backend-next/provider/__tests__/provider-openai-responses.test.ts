import { describe, expect, it } from 'vitest'
import type { ModelMessage } from '@onething/contract/stages'
import { OpenAIResponsesProvider, ProviderHttpError, type ModelInfo, type ProviderSink, type ProviderStreamRequest, type ResponsesErrorDetail, type ResponsesErrorExplanation } from '../provider.js'

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUg=='
const PDF_BASE64 = 'JVBERi0xLjQKJcOkw7zDtsOf'

class TestProvider extends OpenAIResponsesProvider {
  readonly id = 'test-responses'
  catalog(): readonly ModelInfo[] {
    return [
      { id: 'thinker', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 8 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'switchable', contextWindow: 400_000, maxOutputTokens: 128_000, pricePerMillionTokens: { input: 1, output: 8 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'plain', contextWindow: 128_000, maxOutputTokens: 16_000, pricePerMillionTokens: { input: 1, output: 2 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } },
    ]
  }
}

type SseEvent = { type: string } & Record<string, unknown>

function sseText(events: readonly SseEvent[]): string {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
}

function sseResponse(events: readonly SseEvent[]): Response {
  return new Response(sseText(events), { status: 200, headers: { 'content-type': 'text/event-stream' } })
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

function request(overrides: Partial<ProviderStreamRequest> = {}): ProviderStreamRequest {
  return { modelId: 'plain', system: '', tools: [], params: {}, signal: new AbortController().signal, messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], ...overrides }
}

const completed = (usage: Record<string, unknown> = { input_tokens: 1, output_tokens: 1 }, incomplete: Record<string, unknown> | null = null): SseEvent =>
  ({ type: incomplete === null ? 'response.completed' : 'response.incomplete', response: { usage, incomplete_details: incomplete } })

describe('OpenAIResponsesProvider', () => {
  it('推理摘要、文本、函数参数三种块各成一个 part 按 partIndex 边到边发;两段摘要之间补空行;加密推理进推理块的 partEnd 标注;用量与缓存命中从 response.completed 读;请求打到 /responses 并带 defaultHeaders', async () => {
    const seen: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', defaultHeaders: { 'x-probe': 'yes' }, fetch: async (url, init) => {
      seen.push({ url: String(url), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: JSON.parse(String(init?.body)) })
      return sseResponse([
        { type: 'response.created', response: { id: 'resp_1' } },
        { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [] } },
        { type: 'response.reasoning_summary_text.delta', output_index: 0, item_id: 'rs_1', summary_index: 0, delta: '想一' },
        { type: 'response.reasoning_summary_text.delta', output_index: 0, item_id: 'rs_1', summary_index: 0, delta: '想' },
        { type: 'response.reasoning_summary_text.delta', output_index: 0, item_id: 'rs_1', summary_index: 1, delta: '再想' },
        { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc-1' } },
        { type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'msg_1', role: 'assistant', content: [] } },
        { type: 'response.output_text.delta', output_index: 1, item_id: 'msg_1', content_index: 0, delta: '答' },
        { type: 'response.output_item.done', output_index: 1, item: { type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: '答' }] } },
        { type: 'response.output_item.added', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read', arguments: '' } },
        { type: 'response.function_call_arguments.delta', output_index: 2, item_id: 'fc_1', delta: '{"pa' },
        { type: 'response.function_call_arguments.delta', output_index: 2, item_id: 'fc_1', delta: 'th":"a.ts"}' },
        { type: 'response.output_item.done', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read', arguments: '{"path":"a.ts"}' } },
        completed({ input_tokens: 12, output_tokens: 7, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: 3 } }),
      ])
    } })
    const { events, sink } = sinkRecorder()
    const result = await provider.streamTurn(request({ modelId: 'thinker', system: 'sys', tools: [{ name: 'read', description: 'd', inputSchema: { type: 'object' }, origin: 'core' }] }), sink)
    expect(events).toEqual([
      'start 0 reasoning', 'chunk 0 想一', 'chunk 0 想', 'chunk 0 \n\n', 'chunk 0 再想', 'end 0 想一想\n\n再想 {"encryptedContent":"enc-1"}',
      'start 1 text', 'chunk 1 答', 'end 1 答',
      'start 2 tool_input read/call_1', 'chunk 2 {"pa', 'chunk 2 th":"a.ts"}', 'end 2 {"path":"a.ts"}',
    ])
    expect(result).toEqual({ finish: 'tool_calls', usage: { inputTokens: 12, outputTokens: 7, cachedInputTokens: 4, reasoningTokens: 3 }, toolCalls: [{ id: 'call_1', name: 'read', args: { path: 'a.ts' } }] })
    expect(seen[0].url).toBe('https://example.test/v1/responses')
    expect(seen[0].headers.get('x-probe')).toBe('yes')
    expect(seen[0].body).toMatchObject({ model: 'thinker', instructions: 'sys', store: false, include: ['reasoning.encrypted_content'], stream: true })
  })

  it('没有摘要的推理项带着加密推理也落一个空推理块(回放靠它);既没摘要也没加密推理的推理项不出块;函数参数没有 delta 时用 done 项上的完整参数', async () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => sseResponse([
      { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc-only' } },
      { type: 'response.output_item.done', output_index: 1, item: { type: 'reasoning', id: 'rs_2', summary: [] } },
      { type: 'response.output_item.added', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'call_9', name: 'write', arguments: '' } },
      { type: 'response.output_item.done', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'call_9', name: 'write', arguments: '{"path":"b"}' } },
      completed(),
    ]) })
    const { events, sink } = sinkRecorder()
    const result = await provider.streamTurn(request(), sink)
    expect(events).toEqual(['start 0 reasoning', 'end 0  {"encryptedContent":"enc-only"}', 'start 1 tool_input write/call_9', 'chunk 1 {"path":"b"}', 'end 1 {"path":"b"}'])
    expect(result.toolCalls).toEqual([{ id: 'call_9', name: 'write', args: { path: 'b' } }])
  })

  it('收场原因:没有函数调用是 stop;response.incomplete 且原因是 max_output_tokens 是 length;有函数调用是 tool_calls(上一条测试)', async () => {
    const text = (index: number): SseEvent[] => [
      { type: 'response.output_text.delta', output_index: index, item_id: 'msg', content_index: 0, delta: '半' },
    ]
    const stopping = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => sseResponse([...text(0), completed({ input_tokens: 5, output_tokens: 2 })]) })
    expect(await stopping.streamTurn(request(), sinkRecorder().sink)).toEqual({ finish: 'stop', usage: { inputTokens: 5, outputTokens: 2 }, toolCalls: [] })
    const truncated = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => sseResponse([...text(0), completed({ input_tokens: 5, output_tokens: 50 }, { reason: 'max_output_tokens' })]) })
    const { events, sink } = sinkRecorder()
    expect(await truncated.streamTurn(request(), sink)).toEqual({ finish: 'length', usage: { inputTokens: 5, outputTokens: 50 }, toolCalls: [] })
    expect(events).toEqual(['start 0 text', 'chunk 0 半', 'end 0 半'])
  })

  it('response.failed 与流里的 error 事件都抛 ProviderHttpError 带服务端的错误码与说明;非 2xx 抛 ProviderHttpError 带状态码', async () => {
    const failing = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => sseResponse([
      { type: 'response.output_text.delta', output_index: 0, item_id: 'msg', content_index: 0, delta: '半' },
      { type: 'response.failed', response: { error: { code: 'server_error', message: '服务端炸了' } } },
    ]) })
    await expect(failing.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 0, message: expect.stringContaining('server_error:服务端炸了') })
    const erroring = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => sseResponse([{ type: 'error', code: 'rate_limit_exceeded', message: '太快了', param: null }]) })
    await expect(erroring.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', message: expect.stringContaining('太快了') })
    const dataOnly = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => new Response(`data: ${JSON.stringify({ type: 'error', code: 'rate_limit_exceeded', message: '太快了', param: null })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } }) })
    await expect(dataOnly.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', message: expect.stringContaining('rate_limit_exceeded:太快了') })
    const rejected = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', maxRetries: 0, fetch: async () => new Response('{"error":{"message":"bad key"}}', { status: 401, headers: { 'content-type': 'application/json' } }) })
    await expect(rejected.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
  })

  it('子类的 explainError 收到错误码、param 与说明,答一句话就替掉缺省文字,答 null 照旧;HTTP 错与流里的 response.failed、error 事件都过它;HTTP 错状态码照实,流里的错用它给的状态码(没给记 0)', async () => {
    const seen: Array<{ code: string | null; param: string | null }> = []
    class ExplainingProvider extends TestProvider {
      protected override explainError(error: ResponsesErrorDetail): ResponsesErrorExplanation | null {
        seen.push({ code: error.code, param: error.param })
        return error.code === 'quota_gone' ? { message: `quota_gone:额度没了(${error.param ?? '无'})`, status: 429 } : null
      }
    }
    const http = new ExplainingProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', maxRetries: 0, fetch: async () => new Response('{"error":{"message":"no quota","code":"quota_gone","param":"model"}}', { status: 429, headers: { 'content-type': 'application/json' } }) })
    await expect(http.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 429, message: 'test-responses 返回 429:quota_gone:额度没了(model)' })
    const failed = new ExplainingProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => sseResponse([{ type: 'response.failed', response: { error: { code: 'quota_gone', message: 'no quota' } } }]) })
    await expect(failed.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 429, message: 'test-responses 返回 429:quota_gone:额度没了(无)' })
    const other = new ExplainingProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => sseResponse([{ type: 'response.failed', response: { error: { code: 'server_error', message: '服务端炸了' } } }]) })
    await expect(other.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ status: 0, message: 'test-responses 返回 0:server_error:服务端炸了' })
    expect(seen).toEqual([{ code: 'quota_gone', param: 'model' }, { code: 'quota_gone', param: null }, { code: 'server_error', param: null }])
  })

  it('中止:流到一半中止抛 AbortError 且不替半截块收尾(由调用方记成 truncated);发出前就中止的也抛 AbortError', async () => {
    const controller = new AbortController()
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async (_url, init) => {
      const signal = init?.signal
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new TextEncoder().encode(sseText([{ type: 'response.output_text.delta', output_index: 0, item_id: 'msg', content_index: 0, delta: '半' }])))
          signal?.addEventListener('abort', () => stream.error(new DOMException('aborted', 'AbortError')))
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    } })
    const { events, sink } = sinkRecorder()
    const abortingSink: ProviderSink = { ...sink, chunk: (i, text) => { sink.chunk(i, text); controller.abort() } }
    await expect(provider.streamTurn(request({ signal: controller.signal }), abortingSink)).rejects.toMatchObject({ name: 'AbortError' })
    expect(events).toEqual(['start 0 text', 'chunk 0 半'])

    let fetched = 0
    const early = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k', fetch: async () => { fetched += 1; return sseResponse([completed()]) } })
    const aborted = new AbortController()
    aborted.abort()
    await expect(early.streamTurn(request({ signal: aborted.signal }), sinkRecorder().sink)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetched).toBe(0)
  })

  it('钥匙来源(ApiKeySource):发请求前先取、每次用最新那把;401 调一次 rejected() 再抛;来源抛的错原样冒出且不出网', async () => {
    const keys = ['tok-1', 'tok-2']
    const calls: string[] = []
    const source = { current: async () => { calls.push('current'); return keys[calls.filter((c) => c === 'current').length - 1] }, rejected: () => { calls.push('rejected') } }
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: source, fetch: async (_url, init) => {
      const authorization = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]).get('authorization') ?? ''
      calls.push(`fetch ${authorization}`)
      return authorization === 'Bearer tok-2' ? new Response(JSON.stringify({ error: { message: 'expired' } }), { status: 401, headers: { 'content-type': 'application/json' } }) : sseResponse([completed()])
    } })
    await provider.streamTurn(request(), sinkRecorder().sink)
    expect(await provider.streamTurn(request(), sinkRecorder().sink).then(() => null, (err: unknown) => err)).toMatchObject({ name: 'ProviderHttpError', status: 401 })
    expect(calls).toEqual(['current', 'fetch Bearer tok-1', 'current', 'fetch Bearer tok-2', 'rejected'])
    const notSignedIn = new ProviderHttpError('test-responses', 401, '没有登录这家服务商')
    const fetched: string[] = []
    const failing = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: { current: async () => { throw notSignedIn }, rejected: () => {} }, fetch: async (url) => { fetched.push(String(url)); return sseResponse([completed()]) } })
    expect(await failing.streamTurn(request(), sinkRecorder().sink).then(() => null, (err: unknown) => err)).toBe(notSignedIn)
    expect(fetched).toEqual([])
  })

  it('钥匙为空不出网直接 401,也不去读环境变量', async () => {
    let fetched = 0
    const keyless = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: '', fetch: async () => { fetched += 1; return sseResponse([completed()]) } })
    await expect(keyless.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
    expect(fetched).toBe(0)
  })

  it('编码:system 进 instructions(为空就不带);store false 恒带;max_output_tokens 照 params;工具面为空不带 tools,有工具是平铺的 function 且 strict false', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const tool = { name: 'read', description: 'd', inputSchema: { type: 'object' }, origin: 'core' }
    const empty = provider.encode(request())
    expect(empty).not.toHaveProperty('instructions')
    expect(empty).not.toHaveProperty('tools')
    expect(empty).not.toHaveProperty('max_output_tokens')
    expect(empty).toMatchObject({ store: false })
    const full = provider.encode(request({ system: 'sys', tools: [tool], params: { maxTokens: 300, temperature: 0.2 } }))
    expect(full).toMatchObject({ instructions: 'sys', max_output_tokens: 300, temperature: 0.2, store: false })
    expect(full.tools).toEqual([{ type: 'function', name: 'read', description: 'd', parameters: { type: 'object' }, strict: false }])
  })

  it('编码:用户消息的文本、图片、PDF 三种段编成 input_text / input_image(data URL,detail auto)/ input_file(文件名 + data URL),顺序照段的顺序;system 角色消息是 developer 的 input_text', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const body = provider.encode(request({ modelId: 'thinker', messages: [
      { id: 's', role: 'system', content: [{ kind: 'text', text: '<system-reminder>\nworkdir: /w\n</system-reminder>' }, { kind: 'image', mime: 'image/png', name: 'env.png', data: PNG_BASE64 }] },
      { id: 'u', role: 'user', content: [
        { kind: 'image', mime: 'image/png', name: 'shot.png', data: PNG_BASE64 },
        { kind: 'document', mime: 'application/pdf', name: '报告.pdf', data: PDF_BASE64 },
        { kind: 'text', text: '看看这两个' },
      ] },
    ] }))
    expect(body.input).toEqual([
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<system-reminder>\nworkdir: /w\n</system-reminder>' }] },
      { type: 'message', role: 'user', content: [
        { type: 'input_image', image_url: `data:image/png;base64,${PNG_BASE64}`, detail: 'auto' },
        { type: 'input_file', filename: '报告.pdf', file_data: `data:application/pdf;base64,${PDF_BASE64}` },
        { type: 'input_text', text: '看看这两个' },
      ] },
    ])
  })

  it('编码:工具结果带图或 PDF 时 output 是 input_text 加 input_image、input_file', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const messages: ModelMessage[] = [{ id: 'a', role: 'assistant', content: [
      { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'a.png' } }, { kind: 'tool_result', toolUseId: 'c1', content: '图片 a.png', isError: false, media: [{ kind: 'image', mime: 'image/png', name: 'a.png', data: PNG_BASE64 }, { kind: 'document', mime: 'application/pdf', name: 'b.pdf', data: 'UERG' }] },
    ] }]
    expect((provider.encode(request({ messages })).input as unknown[]).at(-1)).toEqual({ type: 'function_call_output', call_id: 'c1', output: [
      { type: 'input_text', text: '图片 a.png' }, { type: 'input_image', image_url: `data:image/png;base64,${PNG_BASE64}`, detail: 'auto' },
      { type: 'input_file', filename: 'b.pdf', file_data: 'data:application/pdf;base64,UERG' },
    ] })
  })

  it('编码:一条助手消息拆成 reasoning / message / function_call / function_call_output 项,照段的顺序;带 encryptedContent 的推理段回传成 reasoning 项,只有 signature 或什么都没有的不出现;助手的图片段不发', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const messages: ModelMessage[] = [
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '读两个' }] },
      { id: 'a', role: 'assistant', content: [
        { kind: 'reasoning', text: '想过了', encryptedContent: 'enc-1' },
        { kind: 'reasoning', text: '别家签名的', signature: 'sig' },
        { kind: 'reasoning', text: '什么都没有' },
        { kind: 'text', text: '先读 a' }, { kind: 'text', text: ',再读 b' },
        { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'a' } }, { kind: 'tool_result', toolUseId: 'c1', content: 'A', isError: false },
        { kind: 'tool_use', id: 'c2', name: 'read', input: { path: 'b' } }, { kind: 'tool_result', toolUseId: 'c2', content: 'B', isError: true },
        { kind: 'image', mime: 'image/png', name: 'out.png', data: PNG_BASE64 },
        { kind: 'text', text: '都读完了' },
      ] },
    ]
    expect(provider.encode(request({ messages })).input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '读两个' }] },
      { type: 'reasoning', summary: [], encrypted_content: 'enc-1' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '先读 a' }, { type: 'output_text', text: ',再读 b' }] },
      { type: 'function_call', call_id: 'c1', name: 'read', arguments: '{"path":"a"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'A' },
      { type: 'function_call', call_id: 'c2', name: 'read', arguments: '{"path":"b"}' },
      { type: 'function_call_output', call_id: 'c2', output: 'B' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '都读完了' }] },
    ])
    const withoutEncrypted = provider.encode(request({ messages: [{ id: 'a', role: 'assistant', content: [{ kind: 'reasoning', text: '想过了' }, { kind: 'text', text: '答' }] }] }))
    expect(withoutEncrypted.input).toEqual([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '答' }] }])
  })

  it('include 加密推理:模型声明了 off 以外的档位就带,不管这一轮要不要思考、要哪一档', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    expect(provider.encode(request({ modelId: 'thinker' })).include).toEqual(['reasoning.encrypted_content'])
    expect(provider.encode(request({ modelId: 'switchable' })).include).toEqual(['reasoning.encrypted_content'])
    expect(provider.encode(request({ modelId: 'switchable', params: { thinking: 'off' } })).include).toEqual(['reasoning.encrypted_content'])
  })

  it('include 加密推理:模型只声明了 off 一档、或模型不认识,都不带(宁可丢推理连续性,也不让不会推理的模型回 400)', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    expect(provider.encode(request({ modelId: 'plain' }))).not.toHaveProperty('include')
    expect(provider.encode(request({ modelId: 'plain', params: { thinking: 'high' } }))).not.toHaveProperty('include')
    expect(provider.encode(request({ modelId: 'unknown' }))).not.toHaveProperty('include')
    expect(provider.encode(request({ modelId: 'unknown', params: { thinking: 'high' } }))).not.toHaveProperty('include')
  })

  it('思考档位 off:模型声明里有 off 且这一轮要 off,发 reasoning effort none;模型不认识时要 off 什么都不发', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    expect(provider.encode(request({ modelId: 'switchable', params: { thinking: 'off' } })).reasoning).toEqual({ effort: 'none' })
    expect(provider.encode(request({ modelId: 'unknown', params: { thinking: 'off' } }))).not.toHaveProperty('reasoning')
  })

  it('思考档位:low / medium / high 直传并要摘要;常开的模型要 off 夹到最低档;不给档位时缺省会想的只要摘要不定 effort;不思考的模型不带;模型不认识的照用户给的发', () => {
    const provider = new TestProvider({ baseUrl: 'https://example.test/v1', apiKey: 'k' })
    const reasoningOf = (modelId: string, thinking?: 'off' | 'low' | 'medium' | 'high') => provider.encode(request({ modelId, params: thinking === undefined ? {} : { thinking } })).reasoning
    expect(reasoningOf('switchable', 'low')).toEqual({ effort: 'low', summary: 'auto' })
    expect(reasoningOf('switchable', 'medium')).toEqual({ effort: 'medium', summary: 'auto' })
    expect(reasoningOf('switchable', 'high')).toEqual({ effort: 'high', summary: 'auto' })
    expect(reasoningOf('thinker', 'off')).toEqual({ effort: 'low', summary: 'auto' })
    expect(reasoningOf('switchable')).toEqual({ summary: 'auto' })
    expect(reasoningOf('unknown')).toBeUndefined()
    expect(reasoningOf('plain', 'high')).toBeUndefined()
    expect(reasoningOf('unknown', 'low')).toEqual({ effort: 'low', summary: 'auto' })
  })
})
