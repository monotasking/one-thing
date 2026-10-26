import { describe, expect, it } from 'vitest'
import { THINKING_LEVELS, type ModelMessage } from '@onething/contract/stages'
import { ProviderHttpError, type ApiKeySource, type ProviderSink, type ProviderStreamRequest } from '@onething/backend-next/extension'
import { CHATGPT_UNSUPPORTED_REQUEST_FIELDS, ChatGPTPlanProvider } from '../chatgpt-provider.js'

type SseEvent = { type: string } & Record<string, unknown>

interface Seen {
  readonly url: string
  readonly authorization: string | null
  readonly body: Record<string, unknown>
}

const sink: ProviderSink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
const completed: SseEvent = { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 }, incomplete_details: null } }

function sse(events: readonly SseEvent[]): Response {
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function failure(status: number, code: string, param: string | null = null): Response {
  return new Response(JSON.stringify({ error: { message: `${code} happened`, type: 'invalid_request_error', code, param } }), { status, headers: { 'content-type': 'application/json' } })
}

class RotatingAccess implements ApiKeySource {
  handedOut = 0
  rejections = 0
  async current(): Promise<string> {
    this.handedOut += 1
    return `at-live-${this.handedOut}`
  }
  rejected(): void {
    this.rejections += 1
  }
}

function recording(reply: () => Response = () => sse([completed])) {
  const seen: Seen[] = []
  const access = new RotatingAccess()
  const provider = new ChatGPTPlanProvider(access, async (url, init) => {
    seen.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization'), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    return reply()
  })
  return { provider, seen, access }
}

function turn(overrides: Partial<ProviderStreamRequest> = {}): ProviderStreamRequest {
  return { modelId: 'gpt-6.1-sol', system: '你是 onething', tools: [], params: {}, signal: new AbortController().signal, messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: '你好' }] }], ...overrides }
}

async function rejection(promise: Promise<unknown>): Promise<ProviderHttpError> {
  const err = await promise.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(ProviderHttpError)
  return err as ProviderHttpError
}

describe('ChatGPTPlanProvider', () => {
  it('模型表:四只 GPT-6 一族,单价都记 0;档位是 THINKING_LEVELS 的子集且含缺省档;6.1-sol 与 astra 关不掉,sol 与 luna 能关;都读图片与 PDF', () => {
    const provider = recording().provider
    const models = provider.models()
    expect(models.map((m) => m.id)).toEqual(['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna'])
    for (const model of models) {
      expect(model.pricePerMillionTokens).toEqual({ input: 0, output: 0 })
      expect(model.thinking.levels.every((level) => THINKING_LEVELS.includes(level))).toBe(true)
      expect(model.thinking.levels).toContain(model.thinking.default)
      expect([model.contextWindow, model.maxOutputTokens, model.inputs]).toEqual([1_050_000, 128_000, { image: true, document: true }])
    }
    expect(models.map((m) => m.thinking.levels.includes('off'))).toEqual([false, false, true, true])
  })

  it('请求打到 https://api.openai.com/v1/responses,每次带现取的令牌 Bearer;store false、stream true;系统提示进 instructions、环境块是 developer 消息,没有 role system 的 item', async () => {
    const { provider, seen } = recording()
    const messages: ModelMessage[] = [
      { id: 'env', role: 'system', content: [{ kind: 'text', text: '<环境>工作目录 /w</环境>' }] },
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '你好' }] },
    ]
    await provider.streamTurn(turn({ messages }), sink)
    await provider.streamTurn(turn({ messages }), sink)
    expect(seen.map((s) => [s.url, s.authorization])).toEqual([
      ['https://api.openai.com/v1/responses', 'Bearer at-live-1'],
      ['https://api.openai.com/v1/responses', 'Bearer at-live-2'],
    ])
    expect(seen[0].body).toMatchObject({ model: 'gpt-6.1-sol', instructions: '你是 onething', store: false, stream: true })
    expect(seen[0].body.input).toEqual([
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<环境>工作目录 /w</环境>' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '你好' }] },
    ])
    expect(JSON.stringify(seen[0].body)).not.toContain('"role":"system"')
  })

  it('设了 temperature、maxTokens,extra 里塞了文档列为不支持的十六个字段、还想把 store 改成 true:请求体里一个都没有,store 照旧 false、stream 照旧 true', async () => {
    const { provider, seen } = recording()
    const extra = Object.fromEntries([...CHATGPT_UNSUPPORTED_REQUEST_FIELDS.map((field) => [field, 'x']), ['store', true], ['stream', false]])
    await provider.streamTurn(turn({ params: { temperature: 0.3, maxTokens: 500, extra } }), sink)
    expect(CHATGPT_UNSUPPORTED_REQUEST_FIELDS).toHaveLength(16)
    for (const field of CHATGPT_UNSUPPORTED_REQUEST_FIELDS) expect(field in seen[0].body).toBe(false)
    expect([seen[0].body.store, seen[0].body.stream]).toEqual([false, true])
  })

  it('工具全部放进名为 onething 的 namespace;历史里的 function_call 带 namespace;流里回来的调用(name + namespace)还原成原工具名', async () => {
    const { provider, seen } = recording(() => sse([
      { type: 'response.output_item.added', output_index: 0, item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read', namespace: 'onething', arguments: '' } },
      { type: 'response.function_call_arguments.delta', output_index: 0, item_id: 'fc_1', delta: '{"path":"a.md"}' },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read', namespace: 'onething', arguments: '{"path":"a.md"}' } },
      completed,
    ]))
    const tools = [
      { name: 'read', description: '读文件', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, origin: 'core' },
      { name: 'bash', description: '跑命令', inputSchema: { type: 'object' }, origin: 'core' },
    ]
    const messages: ModelMessage[] = [
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '看看 a.md' }] },
      { id: 'a', role: 'assistant', content: [{ kind: 'tool_use', id: 'call_0', name: 'bash', input: { command: 'ls' } }, { kind: 'tool_result', toolUseId: 'call_0', content: 'a.md', isError: false }] },
    ]
    const result = await provider.streamTurn(turn({ tools, messages }), sink)
    expect(seen[0].body.tools).toEqual([{
      type: 'namespace', name: 'onething', description: expect.any(String),
      tools: [
        { type: 'function', name: 'read', description: '读文件', parameters: tools[0].inputSchema, strict: false },
        { type: 'function', name: 'bash', description: '跑命令', parameters: { type: 'object' }, strict: false },
      ],
    }])
    expect(seen[0].body.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '看看 a.md' }] },
      { type: 'function_call', call_id: 'call_0', name: 'bash', arguments: '{"command":"ls"}', namespace: 'onething' },
      { type: 'function_call_output', call_id: 'call_0', output: 'a.md' },
    ])
    expect(result).toMatchObject({ finish: 'tool_calls', toolCalls: [{ id: 'call_1', name: 'read', args: { path: 'a.md' } }] })
    await provider.streamTurn(turn(), sink)
    expect('tools' in seen[1].body).toBe(false)
  })

  it.each([
    [429, 'subscription_sharing_usage_limit_exceeded', null, 'ChatGPT 订阅额度用完了(也可能是这个应用的单独上限),到 https://chatgpt.com/settings/usage 查看'],
    [403, 'subscription_sharing_user_not_eligible', null, '这个账号或工作区用不了 ChatGPT 订阅额度'],
    [503, 'subscription_sharing_usage_unavailable', null, '稍后重试'],
    [503, 'subscription_sharing_user_unavailable', null, '稍后重试'],
    [400, 'subscription_sharing_unsupported_capability', 'tools[0].type', '不支持的东西:tools[0].type'],
  ])('HTTP %i %s → ProviderHttpError 状态码照实,说明换成一句人话', async (status, code, param, sentence) => {
    const { provider, seen } = recording(() => failure(status, code, param))
    const err = await rejection(provider.streamTurn(turn(), sink))
    expect(err.status).toBe(status)
    expect(err.message).toContain(`${code}:`)
    expect(err.message).toContain(sentence)
    expect(seen).toHaveLength(1)
  })

  it('流开始后才以 response.failed 到的额度错误也翻成一句人话,状态码照文档的表(额度用完 429、暂时查不到 503);别的错误码原样', async () => {
    const limited = recording(() => sse([
      { type: 'response.output_text.delta', output_index: 0, item_id: 'm', content_index: 0, delta: '半' },
      { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' } } },
    ]))
    const err = await rejection(limited.provider.streamTurn(turn(), sink))
    expect(err.status).toBe(429)
    expect(err.message).toBe('chatgpt 返回 429:subscription_sharing_usage_limit_exceeded:ChatGPT 订阅额度用完了(也可能是这个应用的单独上限),到 https://chatgpt.com/settings/usage 查看')
    const unavailable = recording(() => sse([{ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_unavailable', message: 'later' } } }]))
    const unavailableErr = await rejection(unavailable.provider.streamTurn(turn(), sink))
    expect(unavailableErr.status).toBe(503)
    expect(unavailableErr.message).toContain('ChatGPT 订阅额度暂时查不到,稍后重试')
    const other = recording(() => failure(403, 'chatpass_v2_scope_not_authorized'))
    expect((await rejection(other.provider.streamTurn(turn(), sink))).message).toBe('chatgpt 返回 403:403 chatpass_v2_scope_not_authorized happened')
  })

  it('不重试:429 只请求一次;401 告诉钥匙来源令牌被拒', async () => {
    const limited = recording(() => failure(429, 'subscription_sharing_usage_limit_exceeded'))
    await rejection(limited.provider.streamTurn(turn(), sink))
    expect(limited.seen).toHaveLength(1)
    const unauthorized = recording(() => failure(401, 'subscription_sharing_invalid_user'))
    expect((await rejection(unauthorized.provider.streamTurn(turn(), sink))).status).toBe(401)
    expect([unauthorized.seen.length, unauthorized.access.rejections]).toEqual([1, 1])
  })

  it('按账号拉回来的型号单价一律记 0(订阅额度内,不让 models.dev 那一层的按量单价盖过来);models.dev 里对 openai', async () => {
    const provider = new ChatGPTPlanProvider(new RotatingAccess(), async () => new Response(JSON.stringify({ object: 'list', data: [{ id: 'gpt-6.2-nova', object: 'model' }] }), { status: 200, headers: { 'content-type': 'application/json' } }))
    expect(await provider.listModels(new AbortController().signal)).toEqual([{ id: 'gpt-6.2-nova', pricePerMillionTokens: { input: 0, output: 0 } }])
    expect(provider.modelsDevProvider).toBe('openai')
  })
})
