import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '@onething/backend-next/extension'
import { OllamaProvider } from '../ollama-provider.js'

const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
const answering = (reply: (path: string, body: Record<string, unknown>) => unknown, status = 200): typeof fetch => async (input, init) => {
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {}
  requests.push({ url: String(input), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body })
  const answer = reply(new URL(String(input)).pathname, body)
  return new Response(Array.isArray(answer) ? answer.map((line) => `${JSON.stringify(line)}\n`).join('') : JSON.stringify(answer), { status })
}
const signal = new AbortController().signal
const LOCAL: ModelInfo = { id: 'm', contextWindow: 65_536, maxOutputTokens: 65_536, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off', 'on'], default: 'on' }, inputs: { image: true, document: false } }
const local = (fetchImpl?: typeof fetch): OllamaProvider => {
  const provider = new OllamaProvider('local', '', fetchImpl)
  provider.adoptModelList([LOCAL])
  return provider
}
const user = (id: string, text: string) => ({ id, role: 'user' as const, content: [{ kind: 'text' as const, text }] })
const ask = (over: object = {}) => ({ modelId: 'm', system: '规矩', messages: [user('u', 'x')], tools: [], params: {}, signal, ...over }) as never

describe('ollama', () => {
  it('本机请求带 num_ctx,与模型卡报的上下文一致;思考档写成 think', () => {
    expect(local().encode(ask({ params: { thinking: 'off', maxTokens: 9 } }))).toMatchObject({ options: { num_ctx: 65_536, num_predict: 9 }, think: false, messages: [{ role: 'system', content: '规矩' }, { role: 'user', content: 'x' }] })
    expect(new OllamaProvider('cloud', 'k').encode(ask({ modelId: 'gpt-oss:120b', params: { thinking: 'low' } }))).toMatchObject({ options: {}, think: 'low' })
  })

  it('工具往返:参数是对象,结果带工具名与 id;上一轮的思考不带,这一轮的带', () => {
    const messages = [
      user('u1', '一'), { id: 'a1', role: 'assistant', content: [{ kind: 'reasoning', text: '旧' }, { kind: 'text', text: '答' }] },
      user('u2', '二'), { id: 'a2', role: 'assistant', content: [{ kind: 'reasoning', text: '新' }, { kind: 'tool_use', id: 't', name: 'read', input: { path: 'a' } }, { kind: 'tool_result', toolUseId: 't', content: '内容', isError: false }] },
    ]
    expect((local().encode(ask({ system: '', messages })) as { messages: unknown }).messages).toEqual([
      { role: 'user', content: '一' }, { role: 'assistant', content: '答' }, { role: 'user', content: '二' },
      { role: 'assistant', content: '', thinking: '新', tool_calls: [{ id: 't', function: { name: 'read', arguments: { path: 'a' } } }] },
      { role: 'tool', content: '内容', tool_name: 'read', tool_call_id: 't' },
    ])
  })

  it('流:思考、正文、工具调用各成一块,用量取最后一行', async () => {
    const parts: string[] = []
    const kinds: string[] = []
    const line = (message: object, rest: object = {}) => ({ message: { role: 'assistant', content: '', ...message }, done: false, ...rest })
    const provider = local(answering(() => [line({ thinking: '想' }), line({ thinking: '想' }), line({ content: '好' }), line({ tool_calls: [{ id: 'c1', function: { name: 'read', arguments: { path: 'a' } } }] }), line({}, { done: true, done_reason: 'stop', prompt_eval_count: 7, eval_count: 5 })]))
    const result = await provider.streamTurn(ask(), { partStart: (index, kind) => { kinds[index] = kind }, chunk: () => {}, partEnd: (index, text) => { parts.push(`${kinds[index]}:${text}`) } })
    expect(parts).toEqual(['reasoning:想想', 'text:好', 'tool_input:{"path":"a"}'])
    expect(result).toEqual({ finish: 'tool_calls', usage: { inputTokens: 7, outputTokens: 5 }, toolCalls: [{ id: 'c1', name: 'read', args: { path: 'a' } }] })
  })

  it('本机列表:嵌入模型不列;Modelfile 写了 num_ctx 就用它,没写取模型上限与 65536 里小的;思考档读 thinking.values', async () => {
    const shown: Record<string, object> = {
      big: { capabilities: ['completion', 'thinking', 'vision'], model_info: { 'general.architecture': 'q', 'q.context_length': 262_144 } },
      set: { capabilities: ['completion', 'thinking'], thinking: { values: ['low', 'high'], default: 'high' }, parameters: 'num_ctx    8192', model_info: { 'general.architecture': 'q', 'q.context_length': 262_144 } },
      embed: { capabilities: ['embedding'], model_info: {} },
    }
    const provider = local(answering((path, body) => (path === '/api/tags' ? { models: Object.keys(shown).map((name) => ({ name })) } : shown[String(body.model)])))
    expect(provider.modelsInstalledByUser).toBe(true)
    expect(await provider.listModels(signal)).toMatchObject([
      { id: 'big', contextWindow: 65_536, inputs: { image: true }, thinking: { thinks: true, switchable: true, default: 'on' } },
      { id: 'set', contextWindow: 8_192, thinking: { thinks: true, switchable: false, graded: ['low', 'high'], default: 'high' } },
    ])
  })

  it('本机不要钥匙,没在运行时说清楚;云端没钥匙不发请求,有钥匙放进请求头,错误带状态码', async () => {
    const refused: typeof fetch = async () => { throw new TypeError('fetch failed') }
    expect(local().keyMissing()).toBe(false)
    await expect(local(refused).listModels(signal)).rejects.toThrow('Ollama 没在运行')
    const before = requests.length
    await expect(new OllamaProvider('cloud', '', answering(() => ({}))).listModels(signal)).rejects.toMatchObject({ status: 401 })
    expect(requests.length).toBe(before)
    await expect(new OllamaProvider('cloud', 'k', answering(() => ({ error: '太快' }), 429)).streamTurn(ask(), { partStart: () => {}, chunk: () => {}, partEnd: () => {} })).rejects.toMatchObject({ status: 429 })
    expect([requests.at(-1)!.url, requests.at(-1)!.headers.get('authorization')]).toEqual(['https://ollama.com:443/api/chat', 'Bearer k'])
  })

  it('只有本机那家的模型由用户自己装;云端的照厂商列表走', () => {
    expect(new OllamaProvider('cloud', '').modelsInstalledByUser).toBe(false)
  })

  it('停止时抛 AbortError', async () => {
    const stop = new AbortController()
    stop.abort()
    await expect(local(answering(() => [])).streamTurn(ask({ signal: stop.signal }), { partStart: () => {}, chunk: () => {}, partEnd: () => {} })).rejects.toMatchObject({ name: 'AbortError' })
  })
})
