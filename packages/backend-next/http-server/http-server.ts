import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { serve, type ServerType } from '@hono/node-server'
import { Hono } from 'hono'
import { bearerAuth } from 'hono/bearer-auth'
import { HTTPException } from 'hono/http-exception'
import { streamSSE, type SSEStreamingApi } from 'hono/streaming'
import { validator } from 'hono/validator'
import { RPC_PATH, STREAM_PATH, rpcRequestSchema, type CommonErrorCode, type StreamFrame } from '@onething/contract/contract-define'
import type { Logger } from '@onething/backend-next/logging'
import type { Sessions } from '@onething/backend-next/session'
import type { SignalBus } from '@onething/backend-next/signal'
import type { Storage } from '@onething/backend-next/storage'
import { Dispatcher, rpcFailure } from './http-server-dispatcher.js'
import { removeDiscoveryIfMine, writeDiscovery, type DiscoveryRecord } from './http-server-discovery.js'

export { Dispatcher } from './http-server-dispatcher.js'
export { writeDiscovery, removeDiscoveryIfMine, discoveryFile } from './http-server-discovery.js'
export type { DiscoveryRecord } from './http-server-discovery.js'

export interface HttpServerOptions {
  readonly storage: Storage
  readonly dispatcher: Dispatcher
  readonly sessions: Sessions
  readonly signals: SignalBus
  readonly log: Logger
  readonly host?: string
  readonly port?: number
  readonly token?: string
  readonly now: () => number
}

export interface HttpServerAddress {
  readonly host: string
  readonly port: number
  readonly token: string
  readonly baseUrl: string
}

type RpcStatus = 200 | 400 | 404 | 500

export class HttpServer {
  private server: ServerType | null = null
  private readonly token: string
  private readonly streams = new Map<SSEStreamingApi, () => void>()
  private readonly unsubscribe: Array<() => void> = []
  private address: HttpServerAddress | null = null

  constructor(private readonly options: HttpServerOptions) {
    this.token = options.token ?? randomBytes(24).toString('hex')
  }

  async listen(): Promise<HttpServerAddress> {
    const host = this.options.host ?? '127.0.0.1'
    const app = this.routes()
    const bound = await new Promise<AddressInfo>((resolve, reject) => {
      const server = serve({ fetch: app.fetch, hostname: host, port: this.options.port ?? 0 }, resolve)
      server.once('error', reject)
      this.server = server
    })
    const port = bound.port
    this.address = { host, port, token: this.token, baseUrl: `http://${host}:${port}` }
    this.unsubscribe.push(this.options.sessions.onAppended((info) => this.broadcast({ kind: 'record', sessionId: info.sessionId, record: info.record })))
    this.unsubscribe.push(this.options.signals.onAny((name, payload) => this.broadcast({ kind: 'signal', name, payload })))
    const record: DiscoveryRecord = { host, port, token: this.token, pid: process.pid, startedAt: this.options.now(), owner: 'backend-next' }
    await writeDiscovery(this.options.storage, record)
    this.options.log.info('http listening', { host, port })
    return this.address
  }

  addressOrThrow(): HttpServerAddress {
    if (this.address === null) throw new Error('HTTP 面还没 listen')
    return this.address
  }

  openStreams(): number {
    return this.streams.size
  }

  async close(): Promise<void> {
    for (const off of this.unsubscribe.splice(0)) off()
    for (const release of this.streams.values()) release()
    this.streams.clear()
    await removeDiscoveryIfMine(this.options.storage, process.pid)
    const server = this.server
    this.server = null
    if (server === null) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      if ('closeAllConnections' in server) server.closeAllConnections()
    })
  }

  private routes(): Hono {
    const app = new Hono()
    app.use(bearerAuth({ token: this.token }))
    app.onError((err, c) => {
      if (err instanceof HTTPException) return c.json(rpcFailure(codeOf(err), err.message), err.status)
      this.options.log.error('http request failed', { err })
      return c.json(rpcFailure('INTERNAL', err.message), 500)
    })
    app.notFound((c) => c.json(rpcFailure('UNKNOWN_METHOD', `${c.req.method} ${c.req.path}`), 404))
    app.post(
      RPC_PATH,
      validator('json', (value, c) => {
        const parsed = rpcRequestSchema.safeParse(value)
        return parsed.success ? parsed.data : c.json(rpcFailure('INVALID_INPUT', '请求体不是 RPC 信封', parsed.error.issues), 400)
      }),
      async (c) => {
        const result = await this.options.dispatcher.dispatch(c.req.valid('json'), { callerId: 'http' })
        return c.json(result, result.ok ? 200 : statusOf(result.error.code))
      },
    )
    app.get(STREAM_PATH, (c) => streamSSE(c, (stream) => this.serveStream(stream, c.req.query('session') ?? null, Number(c.req.query('after') ?? '0'))))
    return app
  }

  private async serveStream(stream: SSEStreamingApi, sessionId: string | null, after: number): Promise<void> {
    if (sessionId !== null && this.options.sessions.exists(sessionId)) {
      const session = await this.options.sessions.open(sessionId)
      for (const record of await session.records({ after: Number.isFinite(after) ? after : 0 })) await writeFrame(stream, { kind: 'record', sessionId, record })
    }
    await writeFrame(stream, { kind: 'ready', pid: process.pid })
    await new Promise<void>((release) => {
      this.streams.set(stream, release)
      stream.onAbort(release)
    })
    this.streams.delete(stream)
  }

  private broadcast(frame: StreamFrame): void {
    for (const stream of this.streams.keys()) void writeFrame(stream, frame)
  }
}

function writeFrame(stream: SSEStreamingApi, frame: StreamFrame): Promise<void> {
  return stream.writeSSE({ event: frame.kind, data: JSON.stringify(frame) })
}

function codeOf(err: HTTPException): CommonErrorCode {
  if (err.res?.headers.has('www-authenticate')) return 'UNAUTHORIZED'
  if (err.status === 400) return 'INVALID_INPUT'
  if (err.status === 404) return 'UNKNOWN_METHOD'
  return 'INTERNAL'
}

function statusOf(code: string): RpcStatus {
  if (code === 'INVALID_INPUT') return 400
  if (code === 'UNKNOWN_METHOD') return 404
  if (code === 'INTERNAL') return 500
  return 200
}
