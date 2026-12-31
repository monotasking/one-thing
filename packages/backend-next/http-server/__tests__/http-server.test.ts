import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BACKEND_PROTOCOL_VERSION, backendContract } from '@onething/contract/backend'
import { modelsContract } from '@onething/contract/models'
import { Hono } from 'hono'
import { CORE_CONTRACTS } from '@onething/contract/contract-roster'
import { OPENAPI_PATH, callPath, type StreamFrame } from '@onething/contract/contract-define'
import { sessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { Client, Transport, readDiscovery } from '@onething/client-next/client-next'
import { defineExtension } from '@onething/backend-next/extension'
import type { JobRunner } from '@onething/backend-next/job'
import { createStderrLogger, noopLogger } from '@onething/backend-next/logging'
import type { Sessions, SessionsListener } from '@onething/backend-next/session'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { assembleBackend, type Backend } from '../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../extensions/fake-provider/fake-provider-extension.js'
import { HttpServer } from '../http-server.js'

let root: string
let backend: Backend
let client: Client
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-http-'))
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  const address = backend.address()
  if (address === null) throw new Error('no http')
  client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('HTTP 面', () => {
  it('发现文件写了、退出时删;status 查询答得出;错 token 401', async () => {
    const discovery = await readDiscovery(path.join(root, 'store'))
    expect(discovery?.pid).toBe(process.pid)
    expect(discovery?.port).toBe(backend.address()?.port)
    const status = await client.of(backendContract).queries.status({})
    expect(status.contracts.sort()).toEqual(['backend', 'credentials', 'extensions', 'inbox', 'job', 'models', 'session', 'settings', 'spaces', 'task'])
    const catalog = await client.of(modelsContract).queries.list({})
    expect(catalog.providers).toEqual([{ id: 'fake', name: '假服务商', family: 'fake', balance: false, billing: 'metered', settings: null, capabilities: { tools: true, reasoning: true, imageOutput: false }, enabled: true }])
    expect(catalog.models.map((m) => [m.id, m.tokenizer, m.contextWindow])).toEqual([['fake-1', null, 8_000], ['fake-counted', 'fake-words', 8_000]])
    expect((await client.of(modelsContract).queries.list({ providerId: 'nope' })).models).toEqual([])
    expect(status.extensions).toEqual([{ id: 'fake-provider', name: '假服务商', provider: true, tier: 'builtin', status: 'active', reason: null, health: { state: 'ok', surfaces: [], reason: null }, replacedBy: null }])
    const bad = new Client(new Transport({ baseUrl: backend.address()!.baseUrl, token: 'nope' }))
    await expect(bad.of(backendContract).queries.status({})).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await backend.dispose()
    expect(await readDiscovery(path.join(root, 'store'))).toBeNull()
  })

  it('发现文件带线上协议的版本 protocolVersion = 契约的 BACKEND_PROTOCOL_VERSION(从 1 起);其余几格照旧,文件 0600', async () => {
    const file = path.join(root, 'store', 'run', 'http.json')
    const written = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>
    expect(BACKEND_PROTOCOL_VERSION).toBe(1)
    expect(written).toEqual({ host: '127.0.0.1', port: backend.address()?.port, token: backend.address()?.token, pid: process.pid, startedAt: expect.any(Number), owner: 'backend-next', protocolVersion: BACKEND_PROTOCOL_VERSION })
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600)
  })

  it('入参不合契约是 INVALID_INPUT;没有的会话是契约里的固定错误码;没有的路径是 NOT_FOUND', async () => {
    const session = client.of(sessionContract)
    await expect(session.commands.send({ sessionId: '', text: 'x' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(session.commands.send({ sessionId: 'ghost', text: 'x' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    await expect(client.transport.call('session', 'nope', {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('路由抛出的不是 Error(一个字串):答 500 { code: INTERNAL, message 带着它 },日志记一行 error', async () => {
    const lines: string[] = []
    const thrower = defineExtension({
      manifest: { id: 'string-thrower', name: 'string-thrower', version: '0', description: '挂一条抛字串的路由' },
      activate(api) {
        const routes = new Hono()
        routes.post('/api/string-thrower/boom', () => { throw 'kaboom' })
        api.http.mount(routes)
      },
    })
    const other = await assembleBackend({
      storeRoot: path.join(root, 'store-thrower'), extensions: [fakeProviderExtension, thrower], defaults: { providerId: 'fake', modelId: 'fake-1' },
      log: createStderrLogger('test', (line) => { lines.push(line) }),
    })
    try {
      const address = other.address()!
      const response = await fetch(`${address.baseUrl}/api/string-thrower/boom`, { method: 'POST', headers: { authorization: `Bearer ${address.token}`, 'content-type': 'application/json' }, body: '{}' })
      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({ error: { code: 'INTERNAL', message: '后端内部错误:kaboom' } })
      const errors = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.level === 'error')
      expect(errors).toHaveLength(1)
      expect(errors[0]).toMatchObject({ msg: 'http request failed', method: 'POST', path: '/api/string-thrower/boom', err: { value: 'kaboom' } })
    } finally {
      await other.dispose()
    }
  })

  it('一轮对话走 HTTP:建会话、发消息、事件流收到记录与流式块信号、列表与账本查询;客户端断开后服务端不再持有那条流', async () => {
    const fake = backend.host.exportsOf('fake-provider') as FakeProviderExports
    fake.provider.script([{ parts: [{ kind: 'text', text: '你好,世界', chunkSize: 3 }] }])
    const session = client.of(sessionContract)
    const { id } = await session.commands.create({ title: '经 HTTP', workdir: root })
    const controller = new AbortController()
    const frames: StreamFrame[] = []
    const streaming = (async () => {
      for await (const frame of client.transport.stream({ signal: controller.signal, sessionId: id })) {
        frames.push(frame)
        if (frame.kind === 'record' && (frame.record as { type: string }).type === 'run/end') break
      }
    })()
    await waitFor(() => frames.some((f) => f.kind === 'ready'))
    expect(backend.http.openStreams()).toBe(1)
    const sent = await session.commands.send({ sessionId: id, text: '打个招呼' })
    await streaming
    controller.abort()
    await waitFor(() => backend.http.openStreams() === 0)
    const recordTypes = frames.filter((f) => f.kind === 'record').map((f) => (f.record as { type: string }).type)
    expect(recordTypes.slice(0, 2)).toEqual(['ledger/opened', 'session/created'])
    expect(recordTypes).toContain('message/user')
    expect(recordTypes[recordTypes.length - 1]).toBe('run/end')
    const chunks = frames.filter((f) => f.kind === 'signal' && f.name === 'part.chunk').map((f) => (f as { payload: { text: string } }).payload.text)
    expect(chunks.join('')).toBe('你好,世界')
    const page = await session.queries.list({})
    expect(page.items.map((c) => c.id)).toEqual([id])
    const folded = await session.queries.get({ sessionId: id })
    expect(folded.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    const ledger = await session.queries.ledger({ sessionId: id, after: 3 })
    expect(ledger.records[0].seq).toBe(4)
    expect(sent.runId).toBe(folded.messages[1].id)
    expect(await session.queries.inFlight({ sessionId: id })).toBeNull()
  })
})

describe('事件流先登记、再写 ready', () => {
  it('回放到 ready 之间追加的记录排在 ready 之后发:不丢;与回放重叠的那条不重发;别的会话的记录与信号也照样排在后面', async () => {
    const storage = new Storage({ root: path.join(root, 'stub-store'), log: noopLogger, now: () => 0 })
    await storage.ensureLayout()
    const listeners: SessionsListener[] = []
    let replayAsked = false
    let releaseReplay: (records: SealedSessionRecord[]) => void = () => {}
    const replay = new Promise<SealedSessionRecord[]>((resolve) => { releaseReplay = resolve })
    const sessions = {
      exists: (id: string) => id === 's1',
      open: async () => ({ records: () => { replayAsked = true; return replay } }),
      onAppended: (listener: SessionsListener) => { listeners.push(listener); return () => {} },
    } as unknown as Sessions
    const jobs = { onAppended: () => () => {} } as unknown as JobRunner
    const signals = new SignalBus()
    const http = new HttpServer({ storage, sessions, signals, jobs, log: noopLogger, now: () => 0 })
    const address = await http.listen()
    const record = (seq: number, title: string): SealedSessionRecord => ({ seq, time: seq, type: 'session/renamed', data: { title, by: 'user' } })
    const append = (sessionId: string, sealed: SealedSessionRecord): void => { for (const listener of listeners) listener({ sessionId, seq: sealed.seq, byteLength: 0, record: sealed }) }
    const controller = new AbortController()
    const frames: StreamFrame[] = []
    try {
      const reading = (async () => {
        try {
          for await (const frame of new Transport({ baseUrl: address.baseUrl, token: address.token }).stream({ signal: controller.signal, sessionId: 's1', after: 0 })) {
            frames.push(frame)
            if (frame.kind === 'signal' && frame.name === 'test.done') break
          }
        } catch (err) {
          if (!controller.signal.aborted) throw err
        }
      })()
      await waitFor(() => replayAsked)
      expect(http.openStreams()).toBe(1)
      append('s1', record(1, '回放里也有'))
      append('s1', record(2, '回放之后追加'))
      append('other', record(7, '别的会话'))
      signals.emit('test.between', { n: 1 })
      releaseReplay([record(1, '回放里也有')])
      await waitFor(() => frames.some((frame) => frame.kind === 'ready'))
      signals.emit('test.done', {})
      await reading
    } finally {
      controller.abort()
      await http.close()
    }
    const labels = frames.map((frame) => {
      if (frame.kind === 'record') return `record ${frame.sessionId}#${(frame.record as SealedSessionRecord).seq}`
      if (frame.kind === 'signal') return `signal ${frame.name}`
      return frame.kind
    })
    expect(labels).toEqual(['record s1#1', 'ready', 'record s1#2', 'record other#7', 'signal test.between', 'signal test.done'])
  })
})

describe('路由与契约', () => {
  it('名册里每份契约的每条命令 / 查询都有一条 POST 路由;OpenAPI 文档列出它们与事件流', async () => {
    const routes = backend.http.routes()
    for (const contract of CORE_CONTRACTS) {
      for (const name of [...Object.keys(contract.commands), ...Object.keys(contract.queries)]) expect(routes).toContain(`POST ${callPath(contract.id, name)}`)
    }
    const address = backend.address()!
    const response = await fetch(`${address.baseUrl}${OPENAPI_PATH}`, { headers: { authorization: `Bearer ${address.token}` } })
    const doc = (await response.json()) as { paths: Record<string, { post?: { operationId: string; requestBody: unknown } }> }
    expect(doc.paths[callPath('session', 'send')]?.post?.operationId).toBe('session.send')
    expect(doc.paths['/api/stream']).toBeDefined()
    expect(Object.keys(doc.paths).length).toBe(1 + CORE_CONTRACTS.reduce((n, c) => n + Object.keys(c.commands).length + Object.keys(c.queries).length, 0))
  })

  it('挂一只少路由的子应用,装配时就报出少了哪条;已经在听之后不能再挂', async () => {
    const offline = await assembleBackend({ storeRoot: path.join(root, 'offline'), extensions: [], defaults: { providerId: 'fake', modelId: 'fake-1' }, http: false })
    try {
      const incomplete = new Hono()
      incomplete.post('/api/session/create', (c) => c.json({}))
      expect(() => offline.http.mount(incomplete, [sessionContract])).toThrow(/契约 id 重复/)
      const other = { ...sessionContract, id: 'other' }
      expect(() => offline.http.mount(incomplete, [other])).toThrow(/other 的这些命令或查询没有路由:create, branch, send, retry, restore, compact, abort/)
      expect(offline.address()).toBeNull()
    } finally {
      await offline.dispose()
    }
    expect(() => backend.http.mount(new Hono())).toThrow(/已经在听/)
  })
})

async function waitFor(condition: () => boolean, attempts = 200): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}
