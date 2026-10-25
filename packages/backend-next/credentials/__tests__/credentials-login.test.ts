import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LoginSignal } from '@onething/contract/credentials'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import type { Logger, LogFields } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { CREDENTIALS_LOGIN_SIGNAL, CredentialsLogin } from '../credentials-login.js'
import { OAuthFlowError, type OAuthCredential, type OAuthFlow, type OAuthGrant, type OAuthPrevious, type OAuthTokenSet } from '../credentials-oauth.js'
import type { CredentialsPool } from '../credentials-pool.js'
import { CredentialsPools } from '../credentials-pools.js'

interface TestAttempt {
  readonly state: string
  readonly redirectUri: string
}

class TestFlow implements OAuthFlow<TestAttempt> {
  readonly callbackPath = '/auth/callback'
  readonly begun: Array<{ readonly redirectUri: string; readonly previous: OAuthPrevious | null }> = []
  readonly finished: URL[] = []
  readonly revoked: OAuthCredential[] = []
  finishGate: Promise<void> = Promise.resolve()
  failFinish: Error | null = null
  failRevoke = false
  subject = 'user-1'
  private issued = 0

  constructor(readonly preferredPorts: readonly number[] = []) {}

  async begin(input: { readonly redirectUri: string; readonly previous: OAuthPrevious | null }): Promise<{ url: string; attempt: TestAttempt }> {
    this.begun.push(input)
    const state = `state-${this.begun.length}`
    return { url: `https://auth.example.test/authorize?state=${state}&redirect_uri=${encodeURIComponent(input.redirectUri)}&id_token_hint=id-hint-secret`, attempt: { state, redirectUri: input.redirectUri } }
  }

  async finish(callback: URL, attempt: TestAttempt): Promise<OAuthGrant> {
    this.finished.push(callback)
    await this.finishGate
    if (this.failFinish !== null) throw this.failFinish
    if (callback.searchParams.get('state') !== attempt.state) throw new OAuthFlowError('state 对不上')
    this.issued += 1
    return {
      account: { subject: this.subject, email: `${this.subject}@example.test` },
      registration: { clientId: 'app-1' },
      token: { accessToken: `at-secret-${this.issued}`, refreshToken: `rt-secret-${this.issued}`, idToken: `id-secret-${this.issued}`, expiresAt: 999_999, scopes: ['openid'] },
    }
  }

  async refresh(): Promise<OAuthTokenSet> {
    throw new Error('登录测试不刷新')
  }

  async revoke(credential: OAuthCredential): Promise<void> {
    this.revoked.push(credential)
    if (this.failRevoke) throw new Error('revoke boom')
  }
}

let root: string
let pools: CredentialsPools
let pool: CredentialsPool
let signals: SignalBus
let clock: ManualClock
let login: CredentialsLogin
let logLines: string[]
let seen: LoginSignal[]
const holders: Server[] = []

function recordingLogger(lines: string[], ns = 'test'): Logger {
  const record = (level: string) => (msg: string, fields?: LogFields) => { lines.push(JSON.stringify({ level, ns, msg, fields: fields ?? {} }, (_key, value: unknown) => (value instanceof Error ? { name: value.name, message: value.message } : value))) }
  return { debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error'), child: (sub) => recordingLogger(lines, `${ns}.${sub}`) }
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-credentials-login-'))
  const storage = new Storage({ root, log: recordingLogger([]) })
  await storage.ensureLayout()
  signals = new SignalBus()
  clock = createManualClock(1_000)
  logLines = []
  seen = []
  signals.on<LoginSignal>(CREDENTIALS_LOGIN_SIGNAL, (payload) => { seen.push(payload) })
  pools = new CredentialsPools({ storage, signals, clock, log: recordingLogger(logLines, 'pool'), keyring: 'none' })
  pool = pools.of('default')
  login = new CredentialsLogin({ pools, signals, clock, log: recordingLogger(logLines, 'login'), timeoutMs: 60_000 })
})

afterEach(async () => {
  login.dispose()
  for (const server of holders.splice(0)) await new Promise((resolve) => server.close(resolve))
  await pools.close()
  await fs.rm(root, { recursive: true, force: true })
})

const redirectOf = (url: string): URL => new URL(new URL(url).searchParams.get('redirect_uri') ?? '')

function callbackOf(url: string, extra: Record<string, string> = {}): string {
  const target = redirectOf(url)
  target.searchParams.set('state', new URL(url).searchParams.get('state') ?? '')
  target.searchParams.set('code', 'code-1')
  for (const [key, value] of Object.entries(extra)) target.searchParams.set(key, value)
  return target.toString()
}

async function browse(url: string): Promise<{ status: number; text: string }> {
  const response = await fetch(url)
  return { status: response.status, text: await response.text() }
}

async function portBindable(port: number): Promise<boolean> {
  const server = createServer()
  const ok = await new Promise<boolean>((resolve) => {
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => resolve(true))
  })
  if (ok) await new Promise((resolve) => server.close(resolve))
  return ok
}

async function hold(port: number): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', () => resolve()))
  holders.push(server)
  const address = server.address()
  return typeof address === 'object' && address !== null ? address.port : 0
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  return typeof address === 'object' && address !== null ? address.port : 0
}

describe('OAuth 登录的生命周期', () => {
  it('pending → 浏览器 GET 回调 → completed:回调监听在 127.0.0.1 上、redirect 指它;池子多一条 oauth 凭证;回调页说登录完成;之后监听关了、端口能再绑', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    const started = await login.start('default', 'acme')
    const redirect = redirectOf(started.url)
    expect(redirect.hostname).toBe('127.0.0.1')
    expect(redirect.pathname).toBe('/auth/callback')
    expect(flow.begun).toEqual([{ redirectUri: redirect.toString(), previous: null }])
    expect(started.expiresAt).toBe(61_000)
    expect(seen).toEqual([{ flowId: started.flowId, spaceId: 'default', providerId: 'acme', phase: 'pending', error: null, credentialId: null }])
    expect(login.rows()).toEqual([{ flowId: started.flowId, spaceId: 'default', providerId: 'acme', phase: 'pending', error: null, credentialId: null, expiresAt: 61_000 }])
    const page = await browse(callbackOf(started.url))
    expect(page.status).toBe(200)
    expect(page.text).toContain('登录完成,可以关掉这个页面')
    const cards = await pool.list()
    expect(cards).toEqual([{ id: cards[0].id, providerId: 'acme', kind: 'oauth', label: null, account: 'user-1@example.test', expiresAt: 999_999, needsLogin: false, addedAt: 1_000, disabled: false, inUse: true }])
    expect(seen.at(-1)).toEqual({ flowId: started.flowId, spaceId: 'default', providerId: 'acme', phase: 'completed', error: null, credentialId: cards[0].id })
    expect(flow.finished.map((url) => url.toString())).toEqual([callbackOf(started.url)])
    expect(login.rows()).toEqual([{ flowId: started.flowId, spaceId: 'default', providerId: 'acme', phase: 'completed', error: null, credentialId: cards[0].id, expiresAt: 61_000 }])
    expect(await portBindable(Number(redirect.port))).toBe(true)
  })

  it('只处理第一次回调:第一次还在换令牌时又来一次,第二次答「这次登录已经处理过了」且 finish 只调一次;别的路径 404、不影响这次登录', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    const started = await login.start('default', 'acme')
    const stray = await browse(new URL('/favicon.ico', redirectOf(started.url)).toString())
    expect(stray.status).toBe(404)
    expect(seen.map((signal) => signal.phase)).toEqual(['pending'])
    const release = { open: () => {} }
    flow.finishGate = new Promise((resolve) => { release.open = resolve })
    const first = browse(callbackOf(started.url))
    await waitFor(() => flow.finished.length === 1)
    const second = await browse(callbackOf(started.url, { code: 'code-again' }))
    expect(second.status).toBe(409)
    expect(second.text).toContain('这次登录已经处理过了')
    release.open()
    expect((await first).text).toContain('登录完成')
    expect(flow.finished).toHaveLength(1)
    expect(seen.map((signal) => signal.phase)).toEqual(['pending', 'completed'])
    expect(await pool.list()).toHaveLength(1)
  })

  it('到期 expired、cancel cancelled(第二次 cancel 答 false)、同一家再 start 先取消前一个;三种都关掉监听、端口能再绑', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    const expiring = await login.start('default', 'acme')
    clock.advance(60_000)
    expect(seen.at(-1)).toMatchObject({ flowId: expiring.flowId, phase: 'expired', error: null, credentialId: null })
    expect(await portBindable(Number(redirectOf(expiring.url).port))).toBe(true)
    const cancelled = await login.start('default', 'acme')
    expect(login.cancel(cancelled.flowId)).toEqual({ cancelled: true })
    expect(login.cancel(cancelled.flowId)).toEqual({ cancelled: false })
    expect(seen.at(-1)).toMatchObject({ flowId: cancelled.flowId, phase: 'cancelled' })
    expect(await portBindable(Number(redirectOf(cancelled.url).port))).toBe(true)
    const replaced = await login.start('default', 'acme')
    const replacing = await login.start('default', 'acme')
    expect(seen.slice(-3).map((signal) => [signal.flowId, signal.phase])).toEqual([[replaced.flowId, 'pending'], [replaced.flowId, 'cancelled'], [replacing.flowId, 'pending']])
    expect(await portBindable(Number(redirectOf(replaced.url).port))).toBe(true)
    expect(login.rows().map((row) => [row.flowId, row.phase])).toEqual([[replacing.flowId, 'pending'], [replaced.flowId, 'cancelled'], [cancelled.flowId, 'cancelled'], [expiring.flowId, 'expired']])
    await expect(login.complete(expiring.flowId, callbackOf(expiring.url))).rejects.toMatchObject({ code: 'LOGIN_FLOW_NOT_FOUND' })
    clock.advance(60_000)
    expect(seen.at(-1)).toMatchObject({ flowId: replacing.flowId, phase: 'expired' })
    expect(clock.pendingTimers()).toBe(0)
  })

  it('finish 抛 OAuthFlowError:failed 带那句原因、回调页也是那句;信号到时监听已关、端口能再绑;池子没动', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    const started = await login.start('default', 'acme')
    const port = Number(redirectOf(started.url).port)
    const bindableAtSignal: boolean[] = []
    signals.on<LoginSignal>(CREDENTIALS_LOGIN_SIGNAL, (signal) => {
      if (signal.phase === 'failed') void portBindable(port).then((ok) => bindableAtSignal.push(ok))
    })
    flow.failFinish = new OAuthFlowError('授权服务器拒绝了这次登录:access_denied')
    const page = await browse(callbackOf(started.url))
    expect(page.status).toBe(400)
    expect(page.text).toContain('授权服务器拒绝了这次登录:access_denied')
    expect(seen.at(-1)).toEqual({ flowId: started.flowId, spaceId: 'default', providerId: 'acme', phase: 'failed', error: '授权服务器拒绝了这次登录:access_denied', credentialId: null })
    await waitFor(() => bindableAtSignal.length === 1)
    expect(bindableAtSignal).toEqual([true])
    expect(await pool.list()).toEqual([])
    expect(login.rows()).toEqual([{ flowId: started.flowId, spaceId: 'default', providerId: 'acme', phase: 'failed', error: '授权服务器拒绝了这次登录:access_denied', credentialId: null, expiresAt: 61_000 }])
  })

  it('complete 手贴回调地址与浏览器回调同样处理;贴错 state 答 LOGIN_FAILED 并 failed;没有这次登录答 LOGIN_FLOW_NOT_FOUND', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    const pasted = await login.start('default', 'acme')
    expect(await login.complete(pasted.flowId, callbackOf(pasted.url))).toEqual({ ok: true })
    expect(seen.at(-1)).toMatchObject({ flowId: pasted.flowId, phase: 'completed' })
    expect(await portBindable(Number(redirectOf(pasted.url).port))).toBe(true)
    const wrong = await login.start('default', 'acme')
    await expect(login.complete(wrong.flowId, callbackOf(wrong.url, { state: 'forged' }))).rejects.toMatchObject({ code: 'LOGIN_FAILED', message: 'state 对不上' })
    expect(seen.at(-1)).toMatchObject({ flowId: wrong.flowId, phase: 'failed', error: 'state 对不上' })
    await expect(login.complete('nope', 'http://127.0.0.1:1/auth/callback')).rejects.toMatchObject({ code: 'LOGIN_FLOW_NOT_FOUND' })
    expect(await pool.list()).toHaveLength(1)
  })

  it('start 的前置:没登记流程答 OAUTH_NOT_SUPPORTED;credentialId 不在、不是 oauth、是别家的各答 CREDENTIAL_NOT_FOUND / CREDENTIAL_NOT_OAUTH / CREDENTIAL_NOT_FOUND;都不起监听', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    await expect(login.start('default', 'ghost')).rejects.toMatchObject({ code: 'OAUTH_NOT_SUPPORTED' })
    await expect(login.start('default', 'acme', 'nope')).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    const key = await pool.add({ providerId: 'acme', secret: 'sk-acme-0001' })
    await expect(login.start('default', 'acme', key.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_OAUTH' })
    const other = await pool.saveLogin('other', { account: { subject: 'user-1' }, registration: {}, token: { accessToken: 'at-other', expiresAt: 1, scopes: [] } })
    await expect(login.start('default', 'acme', other.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    expect(flow.begun).toEqual([])
    expect(seen).toEqual([])
    expect(login.providers()).toEqual(['acme'])
    expect(() => login.registerFlow('acme', new TestFlow())).toThrow(/已经登记/)
  })

  it('重新登录(带 credentialId):previous 带账号、登记与 ID 令牌;同一个账号换掉同一条(条目数不变);换了账号 failed 带 LOGIN_ACCOUNT_MISMATCH 那句、原条目不动', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    const first = await login.start('default', 'acme')
    await browse(callbackOf(first.url))
    const credentialId = (await pool.list())[0].id
    await pool.setToken(credentialId, null)
    const again = await login.start('default', 'acme', credentialId)
    expect(flow.begun.at(-1)?.previous).toEqual({ account: { subject: 'user-1', email: 'user-1@example.test' }, registration: { clientId: 'app-1' }, idToken: null })
    await browse(callbackOf(again.url))
    expect(seen.at(-1)).toMatchObject({ flowId: again.flowId, phase: 'completed', credentialId })
    expect((await pool.list()).map((card) => [card.id, card.kind === 'oauth' && card.needsLogin])).toEqual([[credentialId, false]])
    const third = await login.start('default', 'acme', credentialId)
    expect(flow.begun.at(-1)?.previous?.idToken).toBe('id-secret-2')
    flow.subject = 'user-2'
    const page = await browse(callbackOf(third.url))
    expect(page.status).toBe(400)
    expect(seen.at(-1)).toMatchObject({ flowId: third.flowId, phase: 'failed', credentialId: null })
    expect(seen.at(-1)?.error).toContain('user-2@example.test')
    const entry = await pool.oauthEntry(credentialId)
    expect([entry.account.subject, entry.token?.accessToken]).toEqual(['user-1', 'at-secret-2'])
  })

  it('preferredPorts:依次试,占用的跳过;同一家再 start 先取消前一个再起监听,所以固定端口接着能用;全被占用就让系统给一个', async () => {
    const busy = await hold(0)
    const free = await freePort()
    login.registerFlow('acme', new TestFlow([busy, free]))
    const first = await login.start('default', 'acme')
    expect(Number(redirectOf(first.url).port)).toBe(free)
    const started = await login.start('default', 'acme')
    expect(Number(redirectOf(started.url).port)).toBe(free)
    expect(seen.map((signal) => [signal.flowId, signal.phase])).toEqual([[first.flowId, 'pending'], [first.flowId, 'cancelled'], [started.flowId, 'pending']])
    login.cancel(started.flowId)
    const busyToo = await hold(free)
    const fallback = await login.start('default', 'acme')
    const port = Number(redirectOf(fallback.url).port)
    expect(port).not.toBe(busy)
    expect(port).not.toBe(busyToo)
    expect(port).toBeGreaterThan(0)
  })

  it('logout:有令牌且流程会撤销就先撤销(带当时的令牌),再清令牌、needsLogin true、条目留着;撤销失败不挡登出、remoteRevoked false;apiKey 条目答 CREDENTIAL_NOT_OAUTH', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    const first = await login.start('default', 'acme')
    await browse(callbackOf(first.url))
    const credentialId = (await pool.list())[0].id
    const out = await login.logout('default', credentialId)
    expect(out).toEqual({ card: expect.objectContaining({ id: credentialId, needsLogin: true, expiresAt: null }), remoteRevoked: true })
    expect(flow.revoked.map((credential) => credential.token.refreshToken)).toEqual(['rt-secret-1'])
    expect(await login.logout('default', credentialId)).toMatchObject({ remoteRevoked: false })
    expect(flow.revoked).toHaveLength(1)
    const again = await login.start('default', 'acme', credentialId)
    await browse(callbackOf(again.url))
    flow.failRevoke = true
    expect(await login.logout('default', credentialId)).toMatchObject({ card: { needsLogin: true }, remoteRevoked: false })
    expect(logLines.some((line) => line.includes('logout revoke failed'))).toBe(true)
    const key = await pool.add({ providerId: 'acme', secret: 'sk-acme-0001' })
    await expect(login.logout('default', key.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_OAUTH' })
    expect(await pool.list()).toHaveLength(2)
  })

  it('注销流程会取消这家在等的登录;dispose 取消全部并关掉监听', async () => {
    const off = login.registerFlow('acme', new TestFlow())
    login.registerFlow('other', new TestFlow())
    const acme = await login.start('default', 'acme')
    const other = await login.start('default', 'other')
    off()
    expect(login.providers()).toEqual(['other'])
    expect(seen.at(-1)).toMatchObject({ flowId: acme.flowId, phase: 'cancelled' })
    login.dispose()
    expect(seen.at(-1)).toMatchObject({ flowId: other.flowId, phase: 'cancelled' })
    expect(await portBindable(Number(redirectOf(acme.url).port))).toBe(true)
    expect(await portBindable(Number(redirectOf(other.url).port))).toBe(true)
    await expect(login.start('default', 'other')).rejects.toThrow(/停机/)
  })

  it('日志只记 flowId / providerId / phase 这类:整个登录、失败、登出走一遍,日志里没有授权地址、回调地址、state、授权码与任何令牌', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    const ok = await login.start('default', 'acme')
    await browse(callbackOf(ok.url))
    const failing = await login.start('default', 'acme')
    flow.failFinish = new Error('boom with https://auth.example.test/token?code=code-1')
    await browse(callbackOf(failing.url))
    flow.failFinish = null
    flow.failRevoke = true
    await login.logout('default', (await pool.list())[0].id)
    const text = logLines.join('\n')
    expect(logLines.length).toBeGreaterThan(3)
    for (const secret of ['auth.example.test', '127.0.0.1', '/auth/callback', 'state-', 'code-1', 'id-hint-secret', 'at-secret', 'rt-secret', 'id-secret']) expect(text).not.toContain(secret)
    expect(text).toContain(ok.flowId)
  })
})

async function waitFor(condition: () => boolean, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

describe('登录按空间', () => {
  it('登进 start 给的那个空间:凭证存进那个空间的池子、缺省空间没有;信号与 logins 行带 spaceId;重新登录与登出也按空间找这条凭证;不在的空间 SPACE_NOT_FOUND', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    await pools.openSpace('work')
    await expect(login.start('ghost', 'acme')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    const started = await login.start('work', 'acme')
    expect((await browse(callbackOf(started.url))).status).toBe(200)
    const [card] = await pools.of('work').list()
    expect(card).toMatchObject({ kind: 'oauth', needsLogin: false })
    expect(await pool.list()).toEqual([])
    expect(seen.map((signal) => [signal.spaceId, signal.phase])).toEqual([['work', 'pending'], ['work', 'completed']])
    expect(login.rows()).toEqual([expect.objectContaining({ flowId: started.flowId, spaceId: 'work', phase: 'completed', credentialId: card.id })])
    await expect(login.start('default', 'acme', card.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    await expect(login.logout('default', card.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    expect(await login.logout('work', card.id)).toMatchObject({ card: { id: card.id, needsLogin: true } })
  })

  it('空间删的时候:它那次在等的登录取消、回调监听关掉,它的历史行去掉,已登录的不去服务商那边撤销(只删本地);别的空间的行留着;之后回调到了也写不进那个空间', async () => {
    const flow = new TestFlow()
    login.registerFlow('acme', flow)
    login.registerFlow('other', new TestFlow())
    await pools.openSpace('work')
    const kept = await login.start('default', 'other')
    await browse(callbackOf(kept.url))
    const signedIn = await login.start('work', 'acme')
    await browse(callbackOf(signedIn.url))
    const doomed = await login.start('work', 'acme')
    login.closeSpace('work')
    await pools.closeSpace('work')
    expect(seen.at(-1)).toMatchObject({ flowId: doomed.flowId, spaceId: 'work', phase: 'cancelled' })
    expect(login.rows().map((row) => [row.flowId, row.spaceId])).toEqual([[kept.flowId, 'default']])
    expect(flow.revoked).toEqual([])
    expect((await browse(callbackOf(doomed.url)).catch(() => ({ status: 0, text: '' }))).status).not.toBe(200)
    await expect(login.complete(doomed.flowId, callbackOf(doomed.url))).rejects.toMatchObject({ code: 'LOGIN_FLOW_NOT_FOUND' })
  })
})
