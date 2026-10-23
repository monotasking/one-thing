import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoginSignal } from '@onething/contract/credentials'
import { assembleBackend, type Backend } from '../../../backend.js'
import { FAKE_OAUTH_ISSUER_ENV, fakeOAuthExtension } from '../fake-oauth-extension.js'

interface IssuerLog {
  readonly path: string
  readonly grant?: string
  readonly refreshToken?: string
  readonly authorization?: string
  readonly token?: string
}

let root: string
let backend: Backend | null = null
let server: Server
let issuer: string
let log: IssuerLog[]
let issued: number

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-fake-oauth-'))
  log = []
  issued = 0
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => { body += chunk.toString('utf8') })
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (req.method === 'GET' && url.pathname === '/authorize') {
        const target = new URL(url.searchParams.get('redirect_uri') ?? '')
        target.searchParams.set('code', 'code-1')
        target.searchParams.set('state', url.searchParams.get('state') ?? '')
        res.writeHead(302, { location: target.toString() })
        res.end()
        return
      }
      const form = Object.fromEntries(new URLSearchParams(body))
      if (url.pathname === '/token') {
        issued += 1
        log.push({ path: '/token', grant: form.grant_type, ...(form.refresh_token === undefined ? {} : { refreshToken: form.refresh_token }) })
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ access_token: `at-${issued}`, refresh_token: `rt-${issued}`, expires_in: 60, sub: 'user-1', email: 'u@example.test' }))
        return
      }
      if (url.pathname === '/v1/chat/completions') {
        log.push({ path: url.pathname, authorization: req.headers.authorization ?? '' })
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: '登录后的回答' } }] })}\n\ndata: [DONE]\n\n`)
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  issuer = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
})

afterEach(async () => {
  await backend?.dispose()
  backend = null
  vi.unstubAllEnvs()
  await new Promise((resolve) => server.close(resolve))
  await fs.rm(root, { recursive: true, force: true })
})

async function assemble(): Promise<Backend> {
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeOAuthExtension], defaults: { providerId: 'fake-oauth', modelId: 'fake-oauth-m1' }, http: false })
  return backend
}

describe('fake-oauth 扩展', () => {
  it('没设 ONETHING_NEXT_FAKE_OAUTH_ISSUER 什么都不登记;设成不是 127.0.0.1 的地址也不登记', async () => {
    vi.stubEnv(FAKE_OAUTH_ISSUER_ENV, '')
    const quiet = await assemble()
    expect([quiet.providers.has('default', 'fake-oauth'), quiet.logins.providers()]).toEqual([false, []])
    await quiet.dispose()
    vi.stubEnv(FAKE_OAUTH_ISSUER_ENV, 'https://auth.example.test')
    const remote = await assemble()
    expect([remote.providers.has('default', 'fake-oauth'), remote.logins.providers()]).toEqual([false, []])
  })

  it('设成本机假授权服务器:登录(授权地址 302 到回调)存进一条 oauth 凭证;令牌 60 秒就到期,聊天前先刷新,请求带的是刷新后那把', async () => {
    vi.stubEnv(FAKE_OAUTH_ISSUER_ENV, issuer)
    const b = await assemble()
    expect(b.logins.providers()).toEqual(['fake-oauth'])
    const signals: LoginSignal[] = []
    b.signals.on<LoginSignal>('credentials.login', (signal) => signals.push(signal))
    const started = await b.logins.start('default', 'fake-oauth')
    const page = await fetch(started.url)
    expect(await page.text()).toContain('登录完成')
    expect(signals.map((signal) => signal.phase)).toEqual(['pending', 'completed'])
    expect(await b.credentials.of('default').list()).toEqual([expect.objectContaining({ providerId: 'fake-oauth', kind: 'oauth', account: 'u@example.test', needsLogin: false })])
    const session = await b.sessions.create({ title: '登录后聊天', providerId: 'fake-oauth', modelId: 'fake-oauth-m1' })
    await session.send({ text: '你好' })
    await session.idle()
    expect(log).toEqual([
      { path: '/token', grant: 'authorization_code' },
      { path: '/token', grant: 'refresh_token', refreshToken: 'rt-1' },
      { path: '/v1/chat/completions', authorization: 'Bearer at-2' },
    ])
    const ledger = await b.sessions.readLedger(session.id)
    expect(ledger.at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'completed' } })
  })
})
