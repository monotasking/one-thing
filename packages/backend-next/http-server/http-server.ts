import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { RPC_PATH, STREAM_PATH, type RpcRequest, type StreamFrame } from '@onething/contract/contract-define'
import type { Logger } from '@onething/backend-next/logging'
import type { Sessions } from '@onething/backend-next/session'
import type { SignalBus } from '@onething/backend-next/signal'
import type { Storage } from '@onething/backend-next/storage'
import { Dispatcher } from './http-server-dispatcher.js'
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

export class HttpServer {
  private server: Server | null = null
  private readonly token: string
  private readonly streams = new Set<ServerResponse>()
  private readonly unsubscribe: Array<() => void> = []
  private address: HttpServerAddress | null = null

  constructor(private readonly options: HttpServerOptions) {
    this.token = options.token ?? randomBytes(24).toString('hex')
  }

  async listen(): Promise<HttpServerAddress> {
    const host = this.options.host ?? '127.0.0.1'
    const server = createServer((request, response) => { void this.handle(request, response) })
    this.server = server
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.options.port ?? 0, host, () => { server.off('error', reject); resolve() })
    })
    const bound = server.address()
    const port = typeof bound === 'object' && bound !== null ? bound.port : 0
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

  async close(): Promise<void> {
    for (const off of this.unsubscribe.splice(0)) off()
    for (const stream of this.streams) stream.end()
    this.streams.clear()
    await removeDiscoveryIfMine(this.options.storage, process.pid)
    const server = this.server
    this.server = null
    if (server !== null) await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() })
  }

  private authorized(request: IncomingMessage): boolean {
    return request.headers.authorization === `Bearer ${this.token}`
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://local')
    if (!this.authorized(request)) {
      json(response, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: '没有或错误的 Bearer token' } })
      return
    }
    if (request.method === 'POST' && url.pathname === RPC_PATH) {
      let body: RpcRequest
      try {
        body = JSON.parse(await readBody(request)) as RpcRequest
      } catch {
        json(response, 400, { ok: false, error: { code: 'INVALID_INPUT', message: '请求体不是 JSON' } })
        return
      }
      const result = await this.options.dispatcher.dispatch(body, { callerId: 'http' })
      json(response, result.ok ? 200 : statusOf(result.error.code), result)
      return
    }
    if (request.method === 'GET' && url.pathname === STREAM_PATH) {
      await this.openStream(response, url.searchParams.get('session'), Number(url.searchParams.get('after') ?? '0'))
      return
    }
    json(response, 404, { ok: false, error: { code: 'UNKNOWN_METHOD', message: `没有这个路径:${request.method} ${url.pathname}` } })
  }

  private async openStream(response: ServerResponse, sessionId: string | null, after: number): Promise<void> {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    response.write(':ok\n\n')
    if (sessionId !== null && this.options.sessions.exists(sessionId)) {
      const session = await this.options.sessions.open(sessionId)
      for (const record of await session.records({ after: Number.isFinite(after) ? after : 0 })) {
        writeFrame(response, { kind: 'record', sessionId, record })
      }
    }
    writeFrame(response, { kind: 'ready', pid: process.pid })
    this.streams.add(response)
    response.on('close', () => { this.streams.delete(response) })
  }

  private broadcast(frame: StreamFrame): void {
    for (const stream of this.streams) writeFrame(stream, frame)
  }
}

function writeFrame(response: ServerResponse, frame: StreamFrame): void {
  response.write(`event: ${frame.kind}\ndata: ${JSON.stringify(frame)}\n\n`)
}

function json(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) })
  response.end(text)
}

function statusOf(code: string): number {
  if (code === 'INVALID_INPUT') return 400
  if (code === 'UNKNOWN_METHOD') return 404
  if (code === 'INTERNAL') return 500
  return 200
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}
