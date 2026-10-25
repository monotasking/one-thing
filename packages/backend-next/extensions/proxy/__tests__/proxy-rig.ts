import http from 'node:http'
import net from 'node:net'
import type { AddressInfo } from 'node:net'

export interface CannedAnswer {
  readonly status: number
  readonly headers?: Readonly<Record<string, string>>
  readonly chunks?: readonly string[]
}

export type ProxyBehaviour = 'answer' | 'auth-required' | 'silent'

export interface FakeProxy {
  readonly url: string
  readonly port: number
  readonly forwarded: string[]
  readonly tunnels: string[]
  close(): Promise<void>
}

export interface Upstream {
  readonly port: number
  readonly seen: string[]
  close(): Promise<void>
}

export interface FakeSocks5 {
  readonly url: string
  readonly targets: string[]
  close(): Promise<void>
}

export const CHAT_REPLY = ['你好,', '经过了代理']

export function chatCompletionChunks(texts: readonly string[]): string[] {
  return [...texts.map((text) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}\n\n`), 'data: [DONE]\n\n']
}

export function cannedAnswerFor(url: URL): CannedAnswer {
  if (url.pathname.endsWith('/chat/completions')) return { status: 200, headers: { 'content-type': 'text/event-stream' }, chunks: chatCompletionChunks(CHAT_REPLY) }
  if (url.pathname.endsWith('/generate_204')) return { status: 204 }
  if (url.pathname.endsWith('/status-500')) return { status: 500, chunks: ['boom'] }
  return { status: 200, chunks: [`answered ${url.host}${url.pathname}`] }
}

export async function startFakeProxy(behaviour: ProxyBehaviour = 'answer', forwardHosts: readonly string[] = []): Promise<FakeProxy> {
  const forwarded: string[] = []
  const tunnels: string[] = []
  const sockets = new Set<net.Socket>()
  const server = http.createServer((req, res) => {
    const target = new URL(req.url ?? '/')
    forwarded.push(`${req.method} ${target.href}`)
    if (behaviour === 'silent') return
    if (behaviour === 'auth-required') {
      res.writeHead(407, { 'proxy-authenticate': 'Basic realm="fake"' }).end()
      return
    }
    if (forwardHosts.includes(target.hostname)) {
      const upstream = http.request({ host: '127.0.0.1', port: target.port, method: req.method, path: `${target.pathname}${target.search}`, headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      })
      upstream.on('error', () => res.destroy())
      req.pipe(upstream)
      return
    }
    req.resume()
    writeCanned(res, cannedAnswerFor(target))
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.on('connect', (req, socket) => {
    tunnels.push(req.url ?? '')
    if (behaviour === 'silent') return
    socket.end(behaviour === 'auth-required' ? 'HTTP/1.1 407 Proxy Authentication Required\r\n\r\n' : 'HTTP/1.1 502 Bad Gateway\r\n\r\n')
  })
  const port = await listen(server)
  return {
    url: `http://127.0.0.1:${port}`, port, forwarded, tunnels,
    close: () => closeServer(server, sockets),
  }
}

export async function startUpstream(): Promise<Upstream> {
  const seen: string[] = []
  const sockets = new Set<net.Socket>()
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url ?? ''}`)
    req.resume()
    writeCanned(res, cannedAnswerFor(new URL(req.url ?? '/', `http://${req.headers.host ?? 'upstream'}`)))
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  const port = await listen(server)
  return { port, seen, close: () => closeServer(server, sockets) }
}

export async function startFakeSocks5(): Promise<FakeSocks5> {
  const targets: string[] = []
  const sockets = new Set<net.Socket>()
  const server = net.createServer((client) => {
    sockets.add(client)
    client.once('close', () => sockets.delete(client))
    client.once('data', () => {
      client.write(Buffer.from([5, 0]))
      client.once('data', (request: Buffer) => {
        const { host, port } = socksTargetOf(request)
        targets.push(`${host}:${port}`)
        const upstream = net.connect({ host: '127.0.0.1', port }, () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
          client.pipe(upstream)
          upstream.pipe(client)
        })
        upstream.on('error', () => client.destroy())
        sockets.add(upstream)
        upstream.once('close', () => sockets.delete(upstream))
      })
    })
  })
  const port = await listen(server)
  return { url: `socks5://127.0.0.1:${port}`, targets, close: () => closeServer(server, sockets) }
}

export function unusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => { resolve(port) })
    })
  })
}

function socksTargetOf(request: Buffer): { host: string; port: number } {
  const addressType = request[3]
  if (addressType === 1) return { host: [...request.subarray(4, 8)].join('.'), port: request.readUInt16BE(8) }
  if (addressType === 3) {
    const length = request[4] ?? 0
    return { host: request.subarray(5, 5 + length).toString('utf8'), port: request.readUInt16BE(5 + length) }
  }
  return { host: 'ipv6', port: request.readUInt16BE(20) }
}

function writeCanned(res: http.ServerResponse, answer: CannedAnswer): void {
  res.writeHead(answer.status, answer.headers)
  for (const chunk of answer.chunks ?? []) res.write(chunk)
  res.end()
}

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => { resolve((server.address() as AddressInfo).port) })
  })
}

function closeServer(server: net.Server, sockets: Set<net.Socket>): Promise<void> {
  for (const socket of sockets) socket.destroy()
  return new Promise((resolve) => { server.close(() => { resolve() }) })
}
