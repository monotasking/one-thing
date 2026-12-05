import type { AddressInfo } from 'node:net'
import { serve, type ServerType } from '@hono/node-server'
import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { ApiSpyCapture } from '@onething/contract/api-spy'
import { captureOf, type CaptureStore } from './api-spy-capture.js'
import { API_SPY_PAGE } from './api-spy-page.js'

const HOST = '127.0.0.1'

/** 记下来的请求头白名单。认证头(`authorization` / `x-api-key`)一律不进内存。 */
const HEADER_WHITELIST = new Set([
  'user-agent',
  'anthropic-version',
  'anthropic-beta',
  'openai-beta',
  'x-stainless-lang',
  'x-stainless-package-version',
  'x-title',
])

export interface ApiSpyClock {
  now(): number
}

export interface ApiSpyLogger {
  info(msg: string, fields?: Record<string, unknown>): void
  warn(msg: string, fields?: Record<string, unknown>): void
}

export interface ApiSpyServerOptions {
  readonly store: CaptureStore
  readonly log: ApiSpyLogger
  readonly clock: ApiSpyClock
  readonly enabled: () => boolean
  readonly setEnabled: (enabled: boolean) => Promise<void>
  readonly error: () => string | null
}

export interface ApiSpyAddress {
  readonly port: number
  readonly baseUrl: string
}

/**
 * 假装成 OpenAI / Anthropic 的那台小服务(只绑 127.0.0.1)。
 *
 * `listen` 自己建一个 Hono app;`close` 连在飞的连接一起收掉(停用 / 改端口 / 关机)。
 * 抓到的请求直接进 `CaptureStore` —— 与主后端契约面读的是同一份内存。
 */
export class ApiSpyServer {
  private server: ServerType | null = null
  private addressValue: ApiSpyAddress | null = null
  /** 这只服务的一次性前缀:改端口会换一只实例,编号从 1 重来也不与旧抓包撞 id。 */
  private readonly prefix = Math.random().toString(36).slice(2, 8)
  private sequence = 0

  constructor(private readonly options: ApiSpyServerOptions) {}

  address(): ApiSpyAddress | null {
    return this.addressValue
  }

  async listen(requestedPort: number): Promise<ApiSpyAddress> {
    if (this.server !== null) throw new Error('API 观测台已经在听')
    const app = this.app()
    const bound = await new Promise<{ server: ServerType; port: number }>((resolve, reject) => {
      const server = serve({ fetch: app.fetch, hostname: HOST, port: requestedPort }, (info: AddressInfo) => resolve({ server, port: info.port }))
      server.once('error', (err) => { server.close(() => undefined); reject(err) })
    })
    this.server = bound.server
    this.addressValue = { port: bound.port, baseUrl: `http://${HOST}:${bound.port}` }
    this.options.log.info('api spy listening', { port: bound.port, url: this.addressValue.baseUrl })
    return this.addressValue
  }

  async close(): Promise<void> {
    const server = this.server
    this.server = null
    this.addressValue = null
    if (server === null) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      if ('closeAllConnections' in server) server.closeAllConnections()
    })
    this.options.log.info('api spy stopped')
  }

  private app(): Hono {
    const app = new Hono()
    app.get('/', (c) => c.html(API_SPY_PAGE))
    app.get('/__api-spy', (c) => c.redirect('/'))
    app.get('/__api-spy/state', (c) => c.json({
      enabled: this.options.enabled(),
      running: this.addressValue !== null,
      port: this.addressValue?.port ?? 0,
      baseUrl: this.addressValue?.baseUrl ?? null,
      openaiBaseUrl: this.addressValue === null ? null : `${this.addressValue.baseUrl}/v1`,
      anthropicBaseUrl: this.addressValue?.baseUrl ?? null,
      error: this.options.error(),
      captures: this.options.store.summaries(),
    }))
    app.get('/__api-spy/captures/:id', (c) => {
      const capture = this.options.store.get(c.req.param('id'))
      return capture === undefined ? c.json({ error: 'NOT_FOUND' }, 404) : c.json(capture)
    })
    app.post('/__api-spy/clear', (c) => c.json({ cleared: this.options.store.clear() }))
    app.post('/__api-spy/enabled', async (c) => {
      const body = await readBody(c)
      const enabled = isRecord(body) && body.enabled === true
      if (enabled) {
        await this.options.setEnabled(true)
        return c.json({ enabled: true })
      }
      /* 先让这一句应答发出去,再关自己 —— 关的时候连接会被一起收掉。 */
      setTimeout(() => { void this.options.setEnabled(false).catch((err: unknown) => this.options.log.warn('api spy disable failed', { err })) }, 150)
      return c.json({ enabled: false })
    })

    const chat = (c: Context) => this.handleChat(c)
    const messages = (c: Context) => this.handleMessages(c)
    for (const path of ['/v1/chat/completions', '/chat/completions']) app.post(path, chat)
    for (const path of ['/v1/messages', '/messages']) app.post(path, messages)
    for (const path of ['/v1/messages/count_tokens', '/messages/count_tokens']) app.post(path, (c) => this.handleCountTokens(c))
    for (const path of ['/v1/models', '/models']) app.get(path, (c) => this.handleModels(c))

    app.notFound((c) => c.json({ error: 'NOT_FOUND', message: `没有这个接口:${c.req.method} ${c.req.path}` }, 404))
    return app
  }

  private async handleChat(c: Context): Promise<Response> {
    const read = await readJson(c)
    if (read === null) return c.json(openAiError('请求体不是 JSON 对象', 400), 400)
    if (!this.options.enabled()) return c.json(openAiError('API 观测台已暂停:去设置 → 扩展 → API 观测台 打开'), 503)
    const body = read.body
    const capture = this.record('openai-chat', body, read.raw, c)
    const text = replyTextOf(capture, this.addressValue)
    if (body.stream === true) return this.streamChat(c, capture, text)
    return c.json({
      id: `chatcmpl-${capture.id}`,
      object: 'chat.completion',
      created: Math.floor(capture.at / 1000),
      model: capture.model,
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage: usageOf(capture, text),
    })
  }

  private streamChat(c: Context, capture: ApiSpyCapture, text: string): Response {
    const created = Math.floor(capture.at / 1000)
    const chunk = (delta: Record<string, unknown>, finish: string | null): Record<string, unknown> => ({
      id: `chatcmpl-${capture.id}`,
      object: 'chat.completion.chunk',
      created,
      model: capture.model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({ data: JSON.stringify(chunk({ role: 'assistant', content: '' }, null)) })
      for (const piece of piecesOf(text)) await stream.writeSSE({ data: JSON.stringify(chunk({ content: piece }, null)) })
      await stream.writeSSE({ data: JSON.stringify(chunk({}, 'stop')) })
      await stream.writeSSE({ data: '[DONE]' })
    })
  }

  private async handleMessages(c: Context): Promise<Response> {
    const read = await readJson(c)
    if (read === null) return c.json(anthropicError('请求体不是 JSON 对象'), 400)
    if (!this.options.enabled()) return c.json(anthropicError('API 观测台已暂停:去设置 → 扩展 → API 观测台 打开'), 503)
    const body = read.body
    const capture = this.record('anthropic-messages', body, read.raw, c)
    const text = replyTextOf(capture, this.addressValue)
    if (body.stream === true) return this.streamMessages(c, capture, text)
    return c.json({
      id: `msg_${capture.id}`,
      type: 'message',
      role: 'assistant',
      model: capture.model,
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: anthropicUsage(capture, text),
    })
  }

  private streamMessages(c: Context, capture: ApiSpyCapture, text: string): Response {
    const usage = anthropicUsage(capture, text)
    return streamSSE(c, async (stream) => {
      const event = async (name: string, payload: unknown): Promise<void> => {
        await stream.writeSSE({ event: name, data: JSON.stringify(payload) })
      }
      await event('message_start', {
        type: 'message_start',
        message: {
          id: `msg_${capture.id}`,
          type: 'message',
          role: 'assistant',
          model: capture.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: usage.input_tokens, output_tokens: 0 },
        },
      })
      await event('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
      for (const piece of piecesOf(text)) {
        await event('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } })
      }
      await event('content_block_stop', { type: 'content_block_stop', index: 0 })
      await event('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.output_tokens } })
      await event('message_stop', { type: 'message_stop' })
    })
  }

  private async handleCountTokens(c: Context): Promise<Response> {
    const read = await readJson(c)
    if (read === null) return c.json(anthropicError('请求体不是 JSON 对象'), 400)
    return c.json({ input_tokens: estimateTokens(read.raw.length) })
  }

  private handleModels(c: Context): Response {
    const created = Math.floor(this.options.clock.now() / 1000)
    /* 同一个路径两种形状:Anthropic 的客户端会带 anthropic-version / x-api-key。 */
    if (c.req.header('anthropic-version') !== undefined || c.req.header('x-api-key') !== undefined) {
      return c.json({
        data: [{ type: 'model', id: 'api-spy', display_name: 'API Spy', created_at: new Date(created * 1000).toISOString() }],
        has_more: false,
        first_id: 'api-spy',
        last_id: 'api-spy',
      })
    }
    return c.json({
      object: 'list',
      data: [{ id: 'api-spy', object: 'model', created, owned_by: 'onething' }],
    })
  }

  private record(protocol: 'openai-chat' | 'anthropic-messages', body: Record<string, unknown>, raw: string, c: Context): ApiSpyCapture {
    const at = this.options.clock.now()
    const id = `${at.toString(36)}-${this.prefix}-${(++this.sequence).toString(36)}`
    const headers = headersOf(c)
    const capture = captureOf({ id, at, protocol, body, raw, headers })
    this.options.store.add(capture)
    this.options.log.info('api spy captured', { id, protocol, model: capture.model, messages: capture.messageCount, tools: capture.toolCount })
    return capture
  }
}

function replyTextOf(capture: ApiSpyCapture, address: ApiSpyAddress | null): string {
  const where = address?.baseUrl ?? 'API 观测台'
  return `已记录这次请求:${capture.protocol === 'openai-chat' ? 'OpenAI Chat' : 'Anthropic Messages'}`
    + ` · 模型 ${capture.model} · ${capture.messageCount} 条消息 · ${capture.toolCount} 个工具 · system ${capture.systemChars} 字符。`
    + `\n打开 ${where} 查看系统提示词、工具描述与完整消息。`
}

function usageOf(capture: ApiSpyCapture, text: string): { prompt_tokens: number; completion_tokens: number; total_tokens: number } {
  const prompt = Math.max(1, Math.ceil(capture.requestBytes / 4))
  const completion = estimateTokens(text.length)
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion }
}

function anthropicUsage(capture: ApiSpyCapture, text: string): { input_tokens: number; output_tokens: number } {
  return { input_tokens: Math.max(1, Math.ceil(capture.requestBytes / 4)), output_tokens: estimateTokens(text.length) }
}

function estimateTokens(chars: number): number {
  return Math.max(1, Math.ceil(chars / 4))
}

function piecesOf(text: string): string[] {
  const pieces: string[] = []
  for (let index = 0; index < text.length; index += 48) pieces.push(text.slice(index, index + 48))
  return pieces.length === 0 ? [''] : pieces
}

function openAiError(message: string, status = 503): Record<string, unknown> {
  return { error: { message, type: status === 503 ? 'service_unavailable' : 'invalid_request_error', code: status === 503 ? 'api_spy_disabled' : 'invalid_json' } }
}

function anthropicError(message: string): Record<string, unknown> {
  return { type: 'error', error: { type: 'api_error', message } }
}

function headersOf(c: Context): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(c.req.header())) {
    if (!HEADER_WHITELIST.has(name.toLowerCase())) continue
    kept[name.toLowerCase()] = value.length > 300 ? `${value.slice(0, 300)}…` : value
  }
  return kept
}

async function readBody(c: Context): Promise<unknown> {
  const raw = await c.req.text()
  if (raw.trim() === '') return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

async function readJson(c: Context): Promise<{ body: Record<string, unknown>; raw: string } | null> {
  const raw = await c.req.text()
  if (raw.trim() === '') return null
  try {
    const parsed = JSON.parse(raw) as unknown
    return isRecord(parsed) ? { body: parsed, raw } : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
