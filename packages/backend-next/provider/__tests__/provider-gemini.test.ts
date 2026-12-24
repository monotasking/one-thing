import { describe, expect, it } from 'vitest'
import type { ModelContentPart, ModelMessage } from '@onething/contract/stages'
import { GeminiProvider, type ModelInfo, type ProviderSink, type ProviderStreamRequest } from '../provider.js'
import { GEMINI_THINKING_LEVELS } from '../provider-gemini.js'

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUg=='
const PDF_BASE64 = 'JVBERi0xLjQKJcOkw7zDtsOf'

class TestProvider extends GeminiProvider {
  readonly id = 'test-gemini'
  catalog(): readonly ModelInfo[] {
    return [
      { id: 'gemini-3-test', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 2, output: 12 }, thinking: { levels: ['low', 'medium', 'high'], default: 'high' }, inputs: { image: true, document: true } },
      { id: 'gemini-2.5-flash-test', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0.3, output: 2.5 }, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'gemini-2.5-pro-test', contextWindow: 1_048_576, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 1.25, output: 10 }, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' }, inputs: { image: true, document: true } },
      { id: 'plain', contextWindow: 128_000, maxOutputTokens: 8_192, pricePerMillionTokens: { input: 1, output: 2 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } },
    ]
  }
}

type Chunk = Record<string, unknown>

function sseText(chunks: readonly Chunk[]): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')
}

function sseResponse(chunks: readonly Chunk[]): Response {
  return new Response(sseText(chunks), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

const parts = (list: readonly Record<string, unknown>[], extra: Record<string, unknown> = {}): Chunk => ({ candidates: [{ content: { role: 'model', parts: list }, ...extra }] })
const done = (finishReason: string, usageMetadata: Record<string, unknown> = { promptTokenCount: 1, candidatesTokenCount: 1 }): Chunk => ({ candidates: [{ content: { role: 'model', parts: [] }, finishReason }], usageMetadata })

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

const respond = (chunks: readonly Chunk[]) => async () => sseResponse(chunks)

describe('GeminiProvider 的流', () => {
  it('思考、文本、函数调用三种块按出现顺序各成一个 part 边到边发;思考签名进推理块 partEnd 标注的 thoughtSignature 一格;用量四格从 usageMetadata 读(输出 = 回答 + 思考);请求打到 v1beta 的 streamGenerateContent 并带 x-goog-api-key', async () => {
    const seen: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
    const provider = new TestProvider({ baseUrl: 'https://example.test/', apiKey: 'k', fetch: async (url, init) => {
      seen.push({ url: String(url), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: JSON.parse(String(init?.body)) })
      return sseResponse([
        parts([{ text: '想一', thought: true }]),
        parts([{ text: '想', thought: true }]),
        parts([{ text: '答', thoughtSignature: 'sig-1' }]),
        parts([{ text: '完' }]),
        parts([{ functionCall: { id: 'fc-1', name: 'read', args: { path: 'a.ts' } } }]),
        done('STOP', { promptTokenCount: 12, candidatesTokenCount: 7, cachedContentTokenCount: 4, thoughtsTokenCount: 3 }),
      ])
    } })
    const { events, sink } = sinkRecorder()
    const result = await provider.streamTurn(request({ modelId: 'gemini-3-test', system: 'sys', params: { thinking: 'low' }, tools: [{ name: 'read', description: 'd', inputSchema: { type: 'object' }, origin: 'core' }] }), sink)
    expect(events).toEqual([
      'start 0 reasoning', 'chunk 0 想一', 'chunk 0 想', 'end 0 想一想 {"thoughtSignature":"sig-1"}',
      'start 1 text', 'chunk 1 答', 'chunk 1 完', 'end 1 答完',
      'start 2 tool_input read/fc-1', 'chunk 2 {"path":"a.ts"}', 'end 2 {"path":"a.ts"}',
    ])
    expect(result).toEqual({ finish: 'tool_calls', usage: { inputTokens: 12, outputTokens: 10, cachedInputTokens: 4, reasoningTokens: 3 }, toolCalls: [{ id: 'fc-1', name: 'read', args: { path: 'a.ts' } }] })
    expect(seen[0].url).toBe('https://example.test/v1beta/models/gemini-3-test:streamGenerateContent?alt=sse')
    expect(seen[0].headers.get('x-goog-api-key')).toBe('k')
    expect(seen[0].body).toMatchObject({
      systemInstruction: { parts: [{ text: 'sys' }] },
      contents: [{ role: 'user', parts: [{ text: 'x' }] }],
      generationConfig: { thinkingConfig: { includeThoughts: true, thinkingLevel: 'LOW' } },
      tools: [{ functionDeclarations: [{ name: 'read', description: 'd', parametersJsonSchema: { type: 'object' } }] }],
    })
  })

  it('函数调用上带签名而前面没有思考块时,先落一个带签名的空推理块;并行的第二个调用没有签名;没有 id 的调用自己铸一个 call_ 开头且互不相同的 id', async () => {
    const provider = new TestProvider({ apiKey: 'k', fetch: respond([
      parts([{ functionCall: { name: 'read', args: { path: 'a' } }, thoughtSignature: 'sig-fc' }, { functionCall: { name: 'read', args: { path: 'b' } } }]),
      done('STOP'),
    ]) })
    const { events, sink } = sinkRecorder()
    const result = await provider.streamTurn(request(), sink)
    const [first, second] = result.toolCalls
    expect(first.id).toMatch(/^call_/)
    expect(second.id).toMatch(/^call_/)
    expect(first.id).not.toBe(second.id)
    expect(events).toEqual([
      'start 0 reasoning', 'end 0  {"thoughtSignature":"sig-fc"}',
      `start 1 tool_input read/${first.id}`, 'chunk 1 {"path":"a"}', 'end 1 {"path":"a"}',
      `start 2 tool_input read/${second.id}`, 'chunk 2 {"path":"b"}', 'end 2 {"path":"b"}',
    ])
    expect(result.finish).toBe('tool_calls')
  })

  it('签名落点:第一段文本带签名且前面没有思考块时先落带签名的空推理块;文本块已经开着时后到的签名(流尾的空文本段)不记;思考块自己带的签名也记', async () => {
    const leading = new TestProvider({ apiKey: 'k', fetch: respond([parts([{ text: '答', thoughtSignature: 'sig-text' }]), parts([{ text: '', thoughtSignature: 'sig-late' }]), done('STOP')]) })
    const first = sinkRecorder()
    await leading.streamTurn(request(), first.sink)
    expect(first.events).toEqual(['start 0 reasoning', 'end 0  {"thoughtSignature":"sig-text"}', 'start 1 text', 'chunk 1 答', 'end 1 答'])
    const ownSignature = new TestProvider({ apiKey: 'k', fetch: respond([parts([{ text: '想', thought: true, thoughtSignature: 'sig-own' }]), parts([{ text: '答' }]), done('STOP')]) })
    const second = sinkRecorder()
    await ownSignature.streamTurn(request(), second.sink)
    expect(second.events).toEqual(['start 0 reasoning', 'chunk 0 想', 'end 0 想 {"thoughtSignature":"sig-own"}', 'start 1 text', 'chunk 1 答', 'end 1 答'])
    const unsigned = new TestProvider({ apiKey: 'k', fetch: respond([parts([{ text: '想', thought: true }]), parts([{ text: '答' }]), done('STOP')]) })
    const third = sinkRecorder()
    await unsigned.streamTurn(request(), third.sink)
    expect(third.events).toEqual(['start 0 reasoning', 'chunk 0 想', 'end 0 想', 'start 1 text', 'chunk 1 答', 'end 1 答'])
  })

  it('收场原因:STOP 没有函数调用是 stop、有函数调用是 tool_calls(上两条);MAX_TOKENS 是 length;用量取最后一次 usageMetadata', async () => {
    const stopping = new TestProvider({ apiKey: 'k', fetch: respond([parts([{ text: '半' }], {}), { ...parts([{ text: '句' }]), usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 1 } }, done('STOP', { promptTokenCount: 5, candidatesTokenCount: 2 })]) })
    expect(await stopping.streamTurn(request(), sinkRecorder().sink)).toEqual({ finish: 'stop', usage: { inputTokens: 5, outputTokens: 2 }, toolCalls: [] })
    const truncated = new TestProvider({ apiKey: 'k', fetch: respond([parts([{ text: '半' }]), done('MAX_TOKENS', { promptTokenCount: 5, candidatesTokenCount: 50 })]) })
    const { events, sink } = sinkRecorder()
    expect(await truncated.streamTurn(request(), sink)).toEqual({ finish: 'length', usage: { inputTokens: 5, outputTokens: 50 }, toolCalls: [] })
    expect(events).toEqual(['start 0 text', 'chunk 0 半', 'end 0 半'])
  })

  it('SAFETY / RECITATION 收场与提示被拦(promptFeedback.blockReason)都抛 ProviderHttpError 带原因,半截块不替它收尾;非 2xx 抛 ProviderHttpError 带状态码', async () => {
    for (const reason of ['SAFETY', 'RECITATION', 'MALFORMED_FUNCTION_CALL']) {
      const unsafe = new TestProvider({ apiKey: 'k', fetch: respond([parts([{ text: '半' }]), done(reason)]) })
      const { events, sink } = sinkRecorder()
      await expect(unsafe.streamTurn(request(), sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 0, message: expect.stringContaining(`finishReason ${reason}`) })
      expect(events).toEqual(['start 0 text', 'chunk 0 半'])
    }
    const blocked = new TestProvider({ apiKey: 'k', fetch: respond([{ promptFeedback: { blockReason: 'PROHIBITED_CONTENT', blockReasonMessage: '不行' } }]) })
    await expect(blocked.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', message: expect.stringContaining('blockReason PROHIBITED_CONTENT:不行') })
    let attempts = 0
    const rejected = new TestProvider({ apiKey: 'k', maxRetries: 0, fetch: async () => { attempts += 1; return new Response('{"error":{"code":401,"message":"bad key","status":"UNAUTHENTICATED"}}', { status: 401, headers: { 'content-type': 'application/json' } }) } })
    await expect(rejected.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401, message: expect.stringContaining('bad key') })
    expect(attempts).toBe(1)
  })

  it('中止:流到一半中止抛 AbortError 且不替半截块收尾(由调用方记成 truncated);发出前就中止的也抛 AbortError 且不出网', async () => {
    const controller = new AbortController()
    const provider = new TestProvider({ apiKey: 'k', fetch: async (_url, init) => {
      const signal = init?.signal
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new TextEncoder().encode(sseText([parts([{ text: '半' }])])))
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
    const early = new TestProvider({ apiKey: 'k', fetch: async () => { fetched += 1; return sseResponse([done('STOP')]) } })
    const aborted = new AbortController()
    aborted.abort()
    await expect(early.streamTurn(request({ signal: aborted.signal }), sinkRecorder().sink)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetched).toBe(0)
  })

  it('钥匙为空不出网直接 401', async () => {
    let fetched = 0
    const keyless = new TestProvider({ apiKey: '', fetch: async () => { fetched += 1; return sseResponse([done('STOP')]) } })
    await expect(keyless.streamTurn(request(), sinkRecorder().sink)).rejects.toMatchObject({ name: 'ProviderHttpError', status: 401 })
    expect(fetched).toBe(0)
  })
})

describe('GeminiProvider 的编码', () => {
  const provider = new TestProvider({ apiKey: 'k' })

  it('system 进 systemInstruction(为空不带);工具面为空不带 tools,有工具是一组 functionDeclarations 且 schema 原样进 parametersJsonSchema;temperature / maxTokens 进 config;params.extra 并进 config;自动函数调用恒关', () => {
    const empty = provider.encode(request())
    expect(empty.config).toEqual({ automaticFunctionCalling: { disable: true } })
    const schema = { type: 'object', properties: { path: { type: 'string', description: '路径' } }, required: ['path'] }
    const full = provider.encode(request({ system: 'sys', tools: [{ name: 'read', description: 'd', inputSchema: schema, origin: 'core' }], params: { temperature: 0.2, maxTokens: 300, extra: { topK: 3 } } }))
    expect(full.config).toEqual({
      automaticFunctionCalling: { disable: true }, systemInstruction: 'sys', temperature: 0.2, maxOutputTokens: 300, topK: 3,
      tools: [{ functionDeclarations: [{ name: 'read', description: 'd', parametersJsonSchema: schema }] }],
    })
  })

  it('用户消息的文本、图片、PDF 编成 text / inlineData / inlineData,顺序照段的顺序;system 角色消息只取文本、算 user,与相邻的 user 合成一条', () => {
    const body = provider.encode(request({ messages: [
      { id: 's', role: 'system', content: [{ kind: 'text', text: '<system-reminder>\nworkdir: /w\n</system-reminder>' }, { kind: 'image', mime: 'image/png', name: 'env.png', data: PNG_BASE64 }] },
      { id: 'u', role: 'user', content: [
        { kind: 'image', mime: 'image/png', name: 'shot.png', data: PNG_BASE64 },
        { kind: 'document', mime: 'application/pdf', name: '报告.pdf', data: PDF_BASE64 },
        { kind: 'text', text: '看看这两个' },
      ] },
    ] }))
    expect(body.contents).toEqual([{ role: 'user', parts: [
      { text: '<system-reminder>\nworkdir: /w\n</system-reminder>' },
      { inlineData: { mimeType: 'image/png', data: PNG_BASE64 } },
      { inlineData: { mimeType: 'application/pdf', data: PDF_BASE64 } },
      { text: '看看这两个' },
    ] }])
  })

  it('助手消息:tool_use 成 model 的 functionCall(带 id),tool_result 成 user 的 functionResponse(id 对上、name 按 id 查回、文本包成 output,出错包成 error);接着的文本另起一条 model;助手的图片段不发', () => {
    const messages: ModelMessage[] = [
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '读 a' }] },
      { id: 'a', role: 'assistant', content: [
        { kind: 'text', text: '先读 a' },
        { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'a' } }, { kind: 'tool_result', toolUseId: 'c1', content: 'A', isError: false },
        { kind: 'text', text: '再写 b' },
        { kind: 'tool_use', id: 'c2', name: 'write', input: { path: 'b' } }, { kind: 'tool_result', toolUseId: 'c2', content: '没权限', isError: true },
        { kind: 'image', mime: 'image/png', name: 'out.png', data: PNG_BASE64 },
        { kind: 'text', text: '都做完了' },
      ] },
      { id: 'u2', role: 'user', content: [{ kind: 'text', text: '好' }] },
    ]
    expect(provider.encode(request({ messages })).contents).toEqual([
      { role: 'user', parts: [{ text: '读 a' }] },
      { role: 'model', parts: [{ text: '先读 a' }, { functionCall: { id: 'c1', name: 'read', args: { path: 'a' } } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'read', response: { output: 'A' } } }] },
      { role: 'model', parts: [{ text: '再写 b' }, { functionCall: { id: 'c2', name: 'write', args: { path: 'b' } } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'c2', name: 'write', response: { error: '没权限' } } }] },
      { role: 'model', parts: [{ text: '都做完了' }] },
      { role: 'user', parts: [{ text: '好' }] },
    ])
  })

  it('一次请求里并行的几个调用(结果之后紧跟下一个 tool_use)并进同一条 model 与同一条 user;中间隔着推理或文本的是下一步,分开发', () => {
    const parallel: ModelContentPart[] = [
      { kind: 'reasoning', text: '两个都读', thoughtSignature: 'sig-1' },
      { kind: 'tool_use', id: 'c1', name: 'read', input: { path: 'a' } }, { kind: 'tool_result', toolUseId: 'c1', content: 'A', isError: false },
      { kind: 'tool_use', id: 'c2', name: 'read', input: { path: 'b' } }, { kind: 'tool_result', toolUseId: 'c2', content: 'B', isError: false },
      { kind: 'reasoning', text: '再读 c', thoughtSignature: 'sig-2' },
      { kind: 'tool_use', id: 'c3', name: 'read', input: { path: 'c' } }, { kind: 'tool_result', toolUseId: 'c3', content: 'C', isError: false },
    ]
    expect(provider.encode(request({ messages: [{ id: 'a', role: 'assistant', content: parallel }] })).contents).toEqual([
      { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'read', args: { path: 'a' } }, thoughtSignature: 'sig-1' }, { functionCall: { id: 'c2', name: 'read', args: { path: 'b' } } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'read', response: { output: 'A' } } }, { functionResponse: { id: 'c2', name: 'read', response: { output: 'B' } } }] },
      { role: 'model', parts: [{ functionCall: { id: 'c3', name: 'read', args: { path: 'c' } }, thoughtSignature: 'sig-2' }] },
      { role: 'user', parts: [{ functionResponse: { id: 'c3', name: 'read', response: { output: 'C' } } }] },
    ])
  })

  it('思考签名回放:带 thoughtSignature 的推理段不发正文,签名挂到它之后的那个 part(文本或函数调用);没签名的推理段不回传;带签名的推理段后面没有 part 时发成一段带签名的 thought;只有 Anthropic 的 signature 或 Responses 的 encryptedContent 的推理段都不回传', () => {
    const contentsOf = (content: ModelContentPart[]) => provider.encode(request({ messages: [{ id: 'a', role: 'assistant', content }] })).contents
    expect(contentsOf([{ kind: 'reasoning', text: '想过了', thoughtSignature: 'sig' }, { kind: 'text', text: '答' }])).toEqual([{ role: 'model', parts: [{ text: '答', thoughtSignature: 'sig' }] }])
    expect(contentsOf([{ kind: 'reasoning', text: '想过了' }, { kind: 'text', text: '答' }])).toEqual([{ role: 'model', parts: [{ text: '答' }] }])
    expect(contentsOf([{ kind: 'reasoning', text: '别家的', encryptedContent: 'enc' }, { kind: 'text', text: '答' }])).toEqual([{ role: 'model', parts: [{ text: '答' }] }])
    expect(contentsOf([{ kind: 'reasoning', text: 'Claude 的', signature: 'anthropic-sig' }, { kind: 'text', text: '答' }])).toEqual([{ role: 'model', parts: [{ text: '答' }] }])
    expect(contentsOf([{ kind: 'text', text: '答' }, { kind: 'reasoning', text: '收尾的想法', thoughtSignature: 'sig-tail' }])).toEqual([{ role: 'model', parts: [{ text: '答' }, { text: '收尾的想法', thought: true, thoughtSignature: 'sig-tail' }] }])
    expect(contentsOf([{ kind: 'reasoning', text: '一', thoughtSignature: 'sig-a' }, { kind: 'reasoning', text: '二', thoughtSignature: 'sig-b' }, { kind: 'text', text: '答' }])).toEqual([{ role: 'model', parts: [{ text: '一', thought: true, thoughtSignature: 'sig-a' }, { text: '答', thoughtSignature: 'sig-b' }] }])
  })

  it('工具结果里的图片与 PDF:Gemini 3 放进 functionResponse.parts,更早的模型放在同一条 user 的 functionResponse 之后;Gemini 不收的 GIF 换成一句说明', () => {
    const messages: ModelMessage[] = [{ id: 'a', role: 'assistant', content: [
      { kind: 'tool_use', id: 'c1', name: 'read', input: {} }, { kind: 'tool_use', id: 'c2', name: 'read', input: {} },
      { kind: 'tool_result', toolUseId: 'c1', content: 'A', isError: false, media: [{ kind: 'image', mime: 'image/png', name: 'a.png', data: 'QUJD' }, { kind: 'document', mime: 'application/pdf', name: 'b.pdf', data: 'UERG' }] },
      { kind: 'tool_result', toolUseId: 'c2', content: 'B', isError: false, media: [{ kind: 'image', mime: 'image/gif', name: 'b.gif', data: 'QUJD' }] },
    ] }]
    const inline = [{ inlineData: { mimeType: 'image/png', data: 'QUJD' } }, { inlineData: { mimeType: 'application/pdf', data: 'UERG' } }]
    const resultsFor = (modelId: string): unknown => (provider.encode(request({ modelId, messages })).contents as unknown[]).at(-1)
    const refused = { functionResponse: { id: 'c2', name: 'read', response: { output: 'B\n[图片 b.gif 没有给你看:Gemini 不收 image/gif,转成 PNG 再读]' } } }
    expect(resultsFor('gemini-3-flash-preview')).toEqual({ role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'read', response: { output: 'A' }, parts: inline } }, refused] })
    expect(resultsFor('gemini-2.5-flash')).toEqual({ role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'read', response: { output: 'A' } } }, refused, ...inline] })
  })

  it('tool_result 找不到对应的 tool_use 时 name 用 toolUseId;tool_use 的 input 不是对象时 args 发空对象', () => {
    const contents = provider.encode(request({ messages: [{ id: 'a', role: 'assistant', content: [
      { kind: 'tool_use', id: 'c1', name: 'read', input: null },
      { kind: 'tool_result', toolUseId: 'orphan', content: 'x', isError: false },
    ] }] })).contents
    expect(contents).toEqual([
      { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'read', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'orphan', name: 'orphan', response: { output: 'x' } } }] },
    ])
  })

  it('流里记下的签名(标注的 thoughtSignature,不占 Anthropic 的 signature)经推理段回到下一次请求,落在原来那个函数调用上', async () => {
    const annotated: Array<{ index: number; content: string; annotations?: Readonly<Record<string, unknown>> }> = []
    const streaming = new TestProvider({ apiKey: 'k', fetch: respond([parts([{ text: '想', thought: true }]), parts([{ functionCall: { id: 'fc', name: 'read', args: { path: 'a' } }, thoughtSignature: 'sig-x' }]), done('STOP')]) })
    await streaming.streamTurn(request({ modelId: 'gemini-3-test' }), { partStart: () => {}, chunk: () => {}, partEnd: (index, content, annotations) => annotated.push({ index, content, annotations }) })
    expect(annotated[0].annotations).toEqual({ thoughtSignature: 'sig-x' })
    const signature = annotated[0].annotations?.thoughtSignature
    const replay = provider.encode(request({ messages: [{ id: 'a', role: 'assistant', content: [
      { kind: 'reasoning', text: annotated[0].content, thoughtSignature: String(signature) },
      { kind: 'tool_use', id: 'fc', name: 'read', input: JSON.parse(annotated[1].content) },
      { kind: 'tool_result', toolUseId: 'fc', content: 'A', isError: false },
    ] }] }))
    expect(replay.contents).toEqual([
      { role: 'model', parts: [{ functionCall: { id: 'fc', name: 'read', args: { path: 'a' } }, thoughtSignature: 'sig-x' }] },
      { role: 'user', parts: [{ functionResponse: { id: 'fc', name: 'read', response: { output: 'A' } } }] },
    ])
  })
})

describe('GeminiProvider 的思考档位', () => {
  const provider = new TestProvider({ apiKey: 'k' })
  const thinkingOf = (modelId: string, thinking?: 'off' | 'low' | 'medium' | 'high') => provider.encode(request({ modelId, params: thinking === undefined ? {} : { thinking } })).config?.thinkingConfig

  it('映射表:档名大写就是线上的值,minimal 到 xhigh', () => {
    expect(GEMINI_THINKING_LEVELS).toEqual({ minimal: 'MINIMAL', low: 'LOW', medium: 'MEDIUM', high: 'HIGH', xhigh: 'XHIGH' })
  })

  it('协议的标准写法发 thinkingLevel:低 / 中 / 高各一档且带 includeThoughts;常开的模型要 off 夹到最低档 LOW', () => {
    expect(thinkingOf('gemini-3-test', 'low')).toEqual({ includeThoughts: true, thinkingLevel: 'LOW' })
    expect(thinkingOf('gemini-3-test', 'medium')).toEqual({ includeThoughts: true, thinkingLevel: 'MEDIUM' })
    expect(thinkingOf('gemini-3-test', 'high')).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' })
    expect(thinkingOf('gemini-3-test', 'off')).toEqual({ includeThoughts: true, thinkingLevel: 'LOW' })
  })

  it('没选档位时按模型缺省:缺省会想的只带 includeThoughts 把想的内容要回来、不定档;缺省不想的与不思考的模型什么都不发', () => {
    expect(thinkingOf('gemini-3-test')).toEqual({ includeThoughts: true })
    expect(thinkingOf('gemini-2.5-flash-test')).toEqual({ includeThoughts: true })
    expect(thinkingOf('plain')).toBeUndefined()
    expect(thinkingOf('plain', 'high')).toBeUndefined()
  })

  it('模型不认识时照用户给的发,要 off 时什么都不发', () => {
    expect(thinkingOf('gemini-3-unknown', 'high')).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' })
    expect(thinkingOf('gemini-3-unknown', 'off')).toBeUndefined()
    expect(thinkingOf('gemini-3-unknown')).toBeUndefined()
  })
})
