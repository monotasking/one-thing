import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger, type Logger } from '@onething/backend-next/logging'
import { ProviderHttpError } from '@onething/backend-next/provider'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { CREDENTIALS_LOGIN_REQUIRED_SIGNAL, OAUTH_REFRESH_SKEW_MS, OAuthAccess } from '../credentials-oauth-access.js'
import { OAuthRefreshError, type OAuthCredential, type OAuthFlow, type OAuthGrant, type OAuthTokenSet } from '../credentials-oauth.js'
import type { CredentialsPool } from '../credentials-pool.js'
import { CredentialsPools } from '../credentials-pools.js'

const NOW = 1_000_000
const LATER = NOW + 60 * 60_000

class RefreshFlow implements OAuthFlow {
  readonly callbackPath = '/cb'
  readonly preferredPorts: readonly number[] = []
  readonly refreshed: OAuthCredential[] = []
  answer: () => Promise<OAuthTokenSet> = async () => ({ accessToken: `at-${this.refreshed.length}`, refreshToken: `rt-${this.refreshed.length}`, expiresAt: LATER, scopes: [] })

  async begin(): Promise<{ url: string; attempt: unknown }> {
    throw new Error('不登录')
  }

  async finish(): Promise<OAuthGrant> {
    throw new Error('不登录')
  }

  refresh(credential: OAuthCredential): Promise<OAuthTokenSet> {
    this.refreshed.push(credential)
    return this.answer()
  }
}

let root: string
let pool: CredentialsPool
let signals: SignalBus
let clock: ManualClock
let flow: RefreshFlow
let warnings: string[]

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-oauth-access-'))
  const storage = new Storage({ root, log: noopLogger })
  await storage.ensureLayout()
  signals = new SignalBus()
  clock = createManualClock(NOW)
  flow = new RefreshFlow()
  warnings = []
  pool = new CredentialsPools({ storage, signals, clock, log: noopLogger, keyring: 'none' }).of('default')
})

afterEach(async () => {
  await pool.close()
  await fs.rm(root, { recursive: true, force: true })
})

function access(): OAuthAccess {
  const log: Logger = { ...noopLogger, warn: (msg) => { warnings.push(msg) }, child: () => log }
  return new OAuthAccess({ providerId: 'acme', flow, pool, signals, clock, log })
}

function signIn(token: Partial<OAuthTokenSet> & { accessToken: string }, subject = 'user-1'): Promise<{ id: string }> {
  return pool.saveLogin('acme', { account: { subject }, registration: { clientId: 'app-1' }, token: { refreshToken: 'rt-0', expiresAt: LATER, scopes: [], ...token } })
}

async function tokenOf(id: string): Promise<OAuthTokenSet | null> {
  return (await pool.oauthEntry(id)).token
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(() => null, (err: unknown) => err)
}

describe('OAuthAccess:每次请求现取令牌,快过期先刷新', () => {
  it('没登录(没有条目、只有 apiKey、令牌被清、条目停用):抛 401 叫人去 login,不调流程', async () => {
    const source = access()
    const none = await rejectionOf(source.current())
    expect(none).toBeInstanceOf(ProviderHttpError)
    expect(none).toMatchObject({ status: 401, providerId: 'acme' })
    expect(String((none as Error).message)).toContain('没有登录这家服务商:onething-next login acme')
    await pool.add({ providerId: 'acme', secret: 'sk-acme-0001' })
    const card = await signIn({ accessToken: 'at-live' })
    await pool.setToken(card.id, null)
    expect(await rejectionOf(source.current())).toMatchObject({ status: 401 })
    await pool.setToken(card.id, { accessToken: 'at-live', expiresAt: LATER, scopes: [] })
    await pool.setDisabled(card.id, true)
    expect(await rejectionOf(source.current())).toMatchObject({ status: 401 })
    expect(flow.refreshed).toEqual([])
  })

  it('离到期还远就直接用现在的令牌;进了提前量(OAUTH_REFRESH_SKEW_MS)才刷新,刷新结果写回池子;并发两次 current 只刷新一次', async () => {
    const source = access()
    const card = await signIn({ accessToken: 'at-live', expiresAt: NOW + OAUTH_REFRESH_SKEW_MS + 1 })
    expect(await source.current()).toBe('at-live')
    expect(flow.refreshed).toEqual([])
    clock.advance(1)
    const release = { open: () => {} }
    const gate = new Promise<void>((resolve) => { release.open = resolve })
    flow.answer = async () => {
      await gate
      return { accessToken: 'at-fresh', refreshToken: 'rt-fresh', expiresAt: LATER, scopes: ['openid'] }
    }
    const both = Promise.all([source.current(), source.current()])
    await new Promise((resolve) => setTimeout(resolve, 10))
    release.open()
    expect(await both).toEqual(['at-fresh', 'at-fresh'])
    expect(flow.refreshed.map((credential) => [credential.token.accessToken, credential.token.refreshToken, credential.account.subject, credential.registration.clientId])).toEqual([['at-live', 'rt-0', 'user-1', 'app-1']])
    expect(await tokenOf(card.id)).toEqual({ accessToken: 'at-fresh', refreshToken: 'rt-fresh', expiresAt: LATER, scopes: ['openid'] })
    expect(await source.current()).toBe('at-fresh')
    expect(flow.refreshed).toHaveLength(1)
  })

  it('刷新令牌失效(dead):令牌清成 null、发 credentials.loginRequired、抛 401「登录已失效」;之后再取是没登录', async () => {
    const source = access()
    const required: unknown[] = []
    signals.on(CREDENTIALS_LOGIN_REQUIRED_SIGNAL, (payload) => required.push(payload))
    const card = await signIn({ accessToken: 'at-old', expiresAt: NOW + 10 })
    flow.answer = async () => { throw new OAuthRefreshError('dead', 'invalid_grant') }
    const dead = await rejectionOf(source.current())
    expect(dead).toBeInstanceOf(ProviderHttpError)
    expect(dead).toMatchObject({ status: 401 })
    expect(String((dead as Error).message)).toContain('登录已失效,请重新登录:onething-next login acme')
    expect(await tokenOf(card.id)).toBeNull()
    expect((await pool.list())[0]).toMatchObject({ id: card.id, needsLogin: true })
    expect(required).toEqual([{ providerId: 'acme', credentialId: card.id, spaceId: 'default' }])
    expect(String(((await rejectionOf(source.current())) as Error).message)).toContain('没有登录这家服务商')
  })

  it('没有刷新令牌:已经过期按失效处理(清令牌、发信号、401);还没过期就照用', async () => {
    const source = access()
    const required: unknown[] = []
    signals.on(CREDENTIALS_LOGIN_REQUIRED_SIGNAL, (payload) => required.push(payload))
    const card = await signIn({ accessToken: 'at-short', refreshToken: undefined, expiresAt: NOW + 1_000 })
    expect(await source.current()).toBe('at-short')
    clock.advance(1_000)
    expect(await rejectionOf(source.current())).toMatchObject({ status: 401 })
    expect(await tokenOf(card.id)).toBeNull()
    expect(required).toEqual([{ providerId: 'acme', credentialId: card.id, spaceId: 'default' }])
    expect(flow.refreshed).toEqual([])
  })

  it('暂时失败(transient 或别的错):令牌还没真过期就用旧的并记 warn;已经过期抛 503;令牌不清', async () => {
    const source = access()
    const card = await signIn({ accessToken: 'at-old', expiresAt: NOW + 1_000 })
    flow.answer = async () => { throw new OAuthRefreshError('transient', '503') }
    expect(await source.current()).toBe('at-old')
    expect(warnings).toEqual(['oauth token refresh failed'])
    flow.answer = async () => { throw new TypeError('fetch failed') }
    expect(await source.current()).toBe('at-old')
    clock.advance(1_000)
    flow.answer = async () => { throw new OAuthRefreshError('transient', '连不上') }
    const failed = await rejectionOf(source.current())
    expect(failed).toBeInstanceOf(ProviderHttpError)
    expect(failed).toMatchObject({ status: 503 })
    expect(await tokenOf(card.id)).toMatchObject({ accessToken: 'at-old' })
    expect(flow.refreshed).toHaveLength(3)
  })

  it('rejected() 之后下一次 current 先刷新(哪怕离到期还远);刷新出来的新令牌不再算被拒', async () => {
    const source = access()
    await signIn({ accessToken: 'at-live' })
    expect(await source.current()).toBe('at-live')
    source.rejected()
    expect(await source.current()).toBe('at-1')
    expect(flow.refreshed.map((credential) => credential.token.accessToken)).toEqual(['at-live'])
    expect(await source.current()).toBe('at-1')
    expect(flow.refreshed).toHaveLength(1)
  })

  it('取的是这家第一条没停用、令牌不为 null 的 oauth 凭证', async () => {
    const source = access()
    const first = await signIn({ accessToken: 'at-first' }, 'user-1')
    await signIn({ accessToken: 'at-second' }, 'user-2')
    expect(await source.current()).toBe('at-first')
    await pool.setToken(first.id, null)
    expect(await source.current()).toBe('at-second')
  })
})
