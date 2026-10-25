import { NO_THINKING, OpenAIChatProvider, type ModelInfo, type ProviderCapabilities } from '@onething/backend-next/extension'

export const FAKE_KEYED_PROVIDER_ID = 'fake-keyed'
export const FAKE_KEYED_MODEL_ID = 'fake-keyed-1'
export const FAKE_KEYED_BASE_URL = 'http://fake-keyed.invalid/v1'

interface ScriptedFailure {
  readonly marker: string
  readonly status: number
  readonly error: { readonly type: string; readonly code: string; readonly message: string }
}

export const FAKE_KEYED_FAILURES: readonly ScriptedFailure[] = [
  { marker: '-quota-', status: 429, error: { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your current quota, please check your plan and billing details.' } },
  { marker: '-invalid-', status: 401, error: { type: 'invalid_request_error', code: 'invalid_api_key', message: 'Incorrect API key provided.' } },
  { marker: '-forbidden-', status: 403, error: { type: 'invalid_request_error', code: 'model_not_allowed', message: 'This key is not allowed to use this model.' } },
  { marker: '-limited-', status: 429, error: { type: 'requests', code: 'rate_limit_exceeded', message: 'Rate limit reached for requests per min.' } },
  { marker: '-down-', status: 503, error: { type: 'server_error', code: 'overloaded', message: 'The server is overloaded, try again later.' } },
]

export const FAKE_KEYED_MIDWAY_MARKER = '-midway-'

export class FakeKeyedProvider extends OpenAIChatProvider {
  readonly id = FAKE_KEYED_PROVIDER_ID
  override readonly capabilities: ProviderCapabilities = { tools: false, reasoning: false, imageOutput: false }

  constructor(apiKey: string) {
    super({ baseUrl: FAKE_KEYED_BASE_URL, apiKey, maxRetries: 0, fetch: answerInProcess })
  }

  catalog(): readonly ModelInfo[] {
    return [{ id: FAKE_KEYED_MODEL_ID, contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: NO_THINKING, inputs: { image: false, document: false } }]
  }
}

export function fakeKeyedAnswer(apiKey: string, question: string): string {
  return `钥匙 ${apiKey.slice(-4)} 答:${question}`
}

async function answerInProcess(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const headers = input instanceof Request ? input.headers : new Headers(init?.headers)
  const apiKey = (headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const failure = FAKE_KEYED_FAILURES.find((one) => apiKey.includes(one.marker))
  if (failure !== undefined) return Response.json({ error: failure.error }, { status: failure.status })
  const url = input instanceof Request ? input.url : String(input)
  if (new URL(url).pathname.endsWith('/models')) return Response.json({ object: 'list', data: [{ id: FAKE_KEYED_MODEL_ID, object: 'model' }] })
  const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}')
  const answer = fakeKeyedAnswer(apiKey, lastUserText(body))
  const frames = apiKey.includes(FAKE_KEYED_MIDWAY_MARKER)
    ? [{ choices: [{ index: 0, delta: { content: answer.slice(0, 4) } }] }, { error: FAKE_KEYED_FAILURES[0]?.error }]
    : [{ choices: [{ index: 0, delta: { content: answer } }] }, { choices: [], usage: { prompt_tokens: 1, completion_tokens: answer.length } }]
  const stream = `${frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('')}data: [DONE]\n\n`
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function lastUserText(body: unknown): string {
  const messages = (body as { messages?: unknown } | null)?.messages
  if (!Array.isArray(messages)) return ''
  const last = [...messages].reverse().find((message: { role?: unknown }) => message.role === 'user') as { content?: unknown } | undefined
  return typeof last?.content === 'string' ? last.content : ''
}
