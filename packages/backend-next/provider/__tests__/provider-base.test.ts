import { describe, expect, it } from 'vitest'
import { AnthropicMessagesProvider, GeminiProvider, OpenAIChatProvider, ProviderHttpError, type ModelInfo, type ProviderSink } from '../provider.js'
import { httpKeyFault } from '../provider-base.js'

const MODEL: ModelInfo = { id: 'm1', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } }
const SINK: ProviderSink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
const request = { modelId: 'm1', system: '', messages: [{ id: 'u', role: 'user' as const, content: [{ kind: 'text' as const, text: '你好' }] }], tools: [], params: {}, signal: new AbortController().signal }

const answering = (status: number, body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }): typeof fetch =>
  (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })) as unknown as typeof fetch

class ChatProbe extends OpenAIChatProvider {
  readonly id = 'chat-probe'
  constructor(fetchImpl: typeof fetch) {
    super({ baseUrl: 'http://chat-probe.invalid/v1', apiKey: 'sk-probe', maxRetries: 0, fetch: fetchImpl })
  }

  catalog(): readonly ModelInfo[] {
    return [MODEL]
  }
}

class MessagesProbe extends AnthropicMessagesProvider {
  readonly id = 'messages-probe'
  constructor(fetchImpl: typeof fetch) {
    super({ baseUrl: 'http://messages-probe.invalid', apiKey: 'sk-ant-probe', maxRetries: 0, fetch: fetchImpl })
  }

  catalog(): readonly ModelInfo[] {
    return [MODEL]
  }
}

class GeminiProbe extends GeminiProvider {
  readonly id = 'gemini-probe'
  constructor() {
    super({ apiKey: 'probe', maxRetries: 0 })
  }

  catalog(): readonly ModelInfo[] {
    return [MODEL]
  }
}

async function faultOf(provider: OpenAIChatProvider | AnthropicMessagesProvider): Promise<{ status: number; code: string | null; fault: unknown }> {
  const failure: unknown = await provider.streamTurn(request, SINK).then(() => null, (err: unknown) => err)
  if (!(failure instanceof ProviderHttpError)) throw new Error(`没有抛 ProviderHttpError:${String(failure)}`)
  return { status: failure.status, code: failure.code, fault: provider.keyFault(failure) }
}

describe('哪些错是钥匙自己的问题(按状态码与错误体)', () => {
  it.each([
    [402, 'Insufficient Balance', null, 'quota'],
    [429, 'You exceeded your current quota', 'insufficient_quota', 'quota'],
    [429, 'Your account is suspended', 'exceeded_current_quota_error', 'quota'],
    [400, 'Your credit balance is too low to access the API.', null, 'quota'],
    [403, '账户余额不足', null, 'quota'],
    [429, 'Rate limit reached for requests', 'rate_limit_exceeded', 'rate-limited'],
    [429, 'Too Many Requests', null, 'rate-limited'],
    [401, 'Unauthorized', null, 'invalid'],
    [400, 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID', 'invalid'],
    [403, 'Your organization has been disabled', null, 'forbidden'],
    [400, 'max_tokens is too large', null, null],
    [404, 'model not found', null, null],
    [500, 'insufficient_quota inside an internal error', null, null],
    [503, 'Service Unavailable', null, null],
    [0, 'Connection error.', null, null],
    [0, 'stream ended', 'insufficient_quota', 'quota'],
  ] as const)('%i %s(code %s)→ %s', (status, body, code, fault) => {
    expect(httpKeyFault(new ProviderHttpError('acme', status, body, code))).toBe(fault)
  })

  it('不是 ProviderHttpError 的(网络断、用户中止)一律不是钥匙的问题', () => {
    const provider = new GeminiProbe()
    const aborted = new Error('aborted')
    aborted.name = 'AbortError'
    expect([provider.keyFault(new TypeError('fetch failed')), provider.keyFault(aborted), provider.keyFault('oops')]).toEqual([null, null, null])
  })

  it('OpenAI Chat 协议:错误体里的 code 跟着 ProviderHttpError 带出来,按它判;流里报的错(状态 0)同样按 code 判', async () => {
    expect(await faultOf(new ChatProbe(answering(429, { error: { message: 'You exceeded your current quota.', type: 'insufficient_quota', code: 'insufficient_quota' } })))).toEqual({ status: 429, code: 'insufficient_quota', fault: 'quota' })
    expect(await faultOf(new ChatProbe(answering(429, { error: { message: 'Rate limit reached.', type: 'requests', code: 'rate_limit_exceeded' } })))).toEqual({ status: 429, code: 'rate_limit_exceeded', fault: 'rate-limited' })
    expect(await faultOf(new ChatProbe(answering(401, { error: { message: 'Incorrect API key provided.', type: 'invalid_request_error', code: 'invalid_api_key' } })))).toEqual({ status: 401, code: 'invalid_api_key', fault: 'invalid' })
    expect(await faultOf(new ChatProbe(answering(503, { error: { message: 'overloaded', type: 'server_error', code: null } })))).toMatchObject({ status: 503, fault: null })
    const midway = `data: ${JSON.stringify({ error: { message: 'quota gone', type: 'insufficient_quota', code: 'insufficient_quota' } })}\n\n`
    expect(await faultOf(new ChatProbe(answering(200, midway, { 'content-type': 'text/event-stream' })))).toEqual({ status: 0, code: 'insufficient_quota', fault: 'quota' })
  })

  it('Anthropic Messages 协议:400「credit balance is too low」算额度用完、401 authentication_error 算无效、529 overloaded 不算', async () => {
    const body = (type: string, message: string) => ({ type: 'error', error: { type, message } })
    expect((await faultOf(new MessagesProbe(answering(400, body('invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'))))).fault).toBe('quota')
    expect((await faultOf(new MessagesProbe(answering(401, body('authentication_error', 'invalid x-api-key'))))).fault).toBe('invalid')
    expect((await faultOf(new MessagesProbe(answering(403, body('permission_error', 'not allowed'))))).fault).toBe('forbidden')
    expect((await faultOf(new MessagesProbe(answering(529, body('overloaded_error', 'Overloaded'))))).fault).toBeNull()
  })

  it('Gemini 协议:429 说的是每分钟的配额 → 被限流(一分钟后回来);每天的配额 → 额度用完', () => {
    const provider = new GeminiProbe()
    const perMinute = new ProviderHttpError('gemini-probe', 429, 'You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 15 per minute')
    const perDay = new ProviderHttpError('gemini-probe', 429, 'You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 1500 per day')
    expect([provider.keyFault(perMinute), provider.keyFault(perDay)]).toEqual(['rate-limited', 'quota'])
  })
})
