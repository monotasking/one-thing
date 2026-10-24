import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { serve, type ServerType } from '@hono/node-server'
import { Hono, type Context } from 'hono'
import { bearerAuth } from 'hono/bearer-auth'
import { HTTPException } from 'hono/http-exception'
import { streamSSE, type SSEStreamingApi } from 'hono/streaming'
import { BACKEND_PROTOCOL_VERSION, type BackendDiscovery } from '@onething/contract/backend'
import { COMMON_ERRORS, ContractError, OPENAPI_PATH, STREAM_PATH, callPath, type CommonErrorCode, type Contract, type ErrorBody, type StreamFrame } from '@onething/contract/contract-define'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { JobRunner } from '@onething/backend-next/job'
import type { Logger } from '@onething/backend-next/logging'
import type { Sessions } from '@onething/backend-next/session'
import type { SignalBus } from '@onething/backend-next/signal'
import type { Storage } from '@onething/backend-next/storage'
import { loopbackCors } from './http-server-cors.js'
import { removeDiscoveryIfMine, writeDiscovery } from './http-server-discovery.js'
import { openApiDocument } from './http-server-openapi.js'

export { invalidInput } from './http-server-invalid-input.js'
export { openApiDocument } from './http-server-openapi.js'
export { writeDiscovery, removeDiscoveryIfMine, discoveryFile } from './http-server-discovery.js'

export interface HttpServerOptions {
  readonly storage: Storage
  readonly sessions: Sessions
  readonly signals: SignalBus
  readonly jobs: JobRunner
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

type ErrorStatus = 400 | 401 | 404 | 500

type OutgoingFrame = Exclude<StreamFrame, { kind: 'record' }> | { readonly kind: 'record'; readonly sessionId: string; readonly record: SealedSessionRecord }

interface OpenStream {
  release: () => void
  held: OutgoingFrame[] | null
}

export class HttpServer {
  private server: ServerType | null = null
  private readonly token: string
  private readonly streams = new Map<SSEStreamingApi, OpenStream>()
  private readonly unsubscribe: Array<() => void> = []
  private address: HttpServerAddress | null = null
  private readonly mounted: Hono[] = []
  private readonly mountedContracts: Contract[] = []

  constructor(private readonly options: HttpServerOptions) {
    this.token = options.token ?? randomBytes(24).toString('hex')
  }

  mount(routes: Hono, contracts: readonly Contract[] = []): void {
    if (this.server !== null) throw new Error('HTTP 面已经在听,路由只能在 listen 之前挂')
    const have = new Set(routes.routes.map((route) => `${route.method} ${route.path}`))
    for (const contract of contracts) {
      if (this.mountedContracts.some((mounted) => mounted.id === contract.id)) throw new Error(`契约 id 重复:${contract.id}`)
      const missing = [...Object.keys(contract.commands), ...Object.keys(contract.queries)].filter((name) => !have.has(`POST ${callPath(contract.id, name)}`))
      if (missing.length > 0) throw new Error(`契约 ${contract.id} 的这些命令或查询没有路由:${missing.join(', ')}`)
    }
    this.mounted.push(routes)
    this.mountedContracts.push(...contracts)
  }

  contracts(): readonly Contract[] {
    return this.mountedContracts
  }

  routes(): readonly string[] {
    return this.mounted.flatMap((routes) => routes.routes.map((route) => `${route.method} ${route.path}`))
  }

  listening(): HttpServerAddress | null {
    return this.address
  }

  openStreams(): number {
    return this.streams.size
  }

  async listen(): Promise<HttpServerAddress> {
    const host = this.options.host ?? '127.0.0.1'
    const app = this.app()
    const bound = await new Promise<AddressInfo>((resolve, reject) => {
      const server = serve({ fetch: app.fetch, hostname: host, port: this.options.port ?? 0 }, resolve)
      server.once('error', reject)
      this.server = server
    })
    const port = bound.port
    this.address = { host, port, token: this.token, baseUrl: `http://${host}:${port}` }
    this.unsubscribe.push(this.options.sessions.onAppended((info) => this.broadcast({ kind: 'record', sessionId: info.sessionId, record: info.record })))
    this.unsubscribe.push(this.options.signals.onAny((name, payload) => this.broadcast({ kind: 'signal', name, payload })))
    this.unsubscribe.push(this.options.jobs.onAppended((info) => this.broadcast({ kind: 'job', jobId: info.jobId, record: info.record })))
    const record: BackendDiscovery = { host, port, token: this.token, pid: process.pid, startedAt: this.options.now(), owner: 'backend-next', protocolVersion: BACKEND_PROTOCOL_VERSION }
    await writeDiscovery(this.options.storage, record)
    this.options.log.info('http listening', { host, port })
    return this.address
  }

  async close(): Promise<void> {
    for (const off of this.unsubscribe.splice(0)) off()
    for (const open of this.streams.values()) open.release()
    this.streams.clear()
    await removeDiscoveryIfMine(this.options.storage, process.pid)
    const server = this.server
    this.server = null
    this.address = null
    if (server === null) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      if ('closeAllConnections' in server) server.closeAllConnections()
    })
  }

  private app(): Hono {
    const app = new Hono()
    app.use(async (c, next) => {
      try {
        await next()
      } catch (thrown) {
        return this.internalError(c, thrown, String(thrown))
      }
    })
    app.use(loopbackCors())
    app.use(bearerAuth({ token: this.token }))
    app.onError((err, c) => {
      if (err instanceof ContractError) return c.json(errorBody(err.code, err.message, err.details), statusOf(err.code))
      if (err instanceof HTTPException) {
        const code = codeOf(err)
        return c.json(errorBody(code, err.message === '' ? COMMON_ERRORS[code] : `${COMMON_ERRORS[code]}:${err.message}`), statusOf(code))
      }
      return this.internalError(c, err, err.message)
    })
    app.notFound((c) => c.json(errorBody('NOT_FOUND', `${COMMON_ERRORS.NOT_FOUND}:${c.req.method} ${c.req.path}`), 404))
    app.get(STREAM_PATH, (c) => streamSSE(c, (stream) => this.serveStream(stream, c.req.query('session') ?? null, Number(c.req.query('after') ?? '0'))))
    const openapi = openApiDocument(this.mountedContracts)
    app.get(OPENAPI_PATH, (c) => c.json(openapi))
    for (const routes of this.mounted) app.route('/', routes)
    return app
  }

  private internalError(c: Context, err: unknown, detail: string): Response {
    this.options.log.error('http request failed', { method: c.req.method, path: c.req.path, err })
    return c.json(errorBody('INTERNAL', `${COMMON_ERRORS.INTERNAL}:${detail}`), 500)
  }

  private async serveStream(stream: SSEStreamingApi, sessionId: string | null, after: number): Promise<void> {
    const open: OpenStream = { release: () => {}, held: [] }
    const closed = new Promise<void>((release) => { open.release = release })
    this.streams.set(stream, open)
    stream.onAbort(() => { open.release() })
    try {
      let through = Number.isFinite(after) ? after : 0
      if (sessionId !== null && this.options.sessions.exists(sessionId)) {
        const session = await this.options.sessions.open(sessionId)
        for (const record of await session.records({ after: through })) {
          await writeFrame(stream, { kind: 'record', sessionId, record })
          through = record.seq
        }
      }
      await writeFrame(stream, { kind: 'ready', pid: process.pid })
      for (let frame = open.held?.shift(); frame !== undefined; frame = open.held?.shift()) {
        if (!(frame.kind === 'record' && frame.sessionId === sessionId && frame.record.seq <= through)) await writeFrame(stream, frame)
      }
      open.held = null
      await closed
    } finally {
      this.streams.delete(stream)
    }
  }

  private broadcast(frame: OutgoingFrame): void {
    for (const [stream, open] of this.streams) {
      if (open.held === null) void writeFrame(stream, frame)
      else open.held.push(frame)
    }
  }
}

function writeFrame(stream: SSEStreamingApi, frame: StreamFrame): Promise<void> {
  return stream.writeSSE({ event: frame.kind, data: JSON.stringify(frame) })
}

function errorBody(code: string, message: string, details?: unknown): ErrorBody {
  return { error: { code, message, ...(details === undefined ? {} : { details }) } }
}

function codeOf(err: HTTPException): CommonErrorCode {
  if (err.res?.headers.has('www-authenticate')) return 'UNAUTHORIZED'
  if (err.status === 400) return 'INVALID_INPUT'
  if (err.status === 404) return 'NOT_FOUND'
  return 'INTERNAL'
}

function statusOf(code: string): ErrorStatus {
  if (code === 'UNAUTHORIZED') return 401
  if (code === 'NOT_FOUND') return 404
  if (code === 'INTERNAL') return 500
  return 400
}
