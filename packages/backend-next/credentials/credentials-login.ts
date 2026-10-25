import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { serve, type ServerType } from '@hono/node-server'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import type { LoginPhase, LoginRow, LoginSignal, OAuthCard } from '@onething/contract/credentials'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { ApiKeySource } from '@onething/backend-next/provider'
import type { SignalBus } from '@onething/backend-next/signal'
import type { OAuthEntry } from './credentials-entry.js'
import { OAuthAccess } from './credentials-oauth-access.js'
import { OAuthFlowError, type OAuthFlow, type OAuthPrevious } from './credentials-oauth.js'
import type { CredentialsPool } from './credentials-pool.js'
import type { CredentialsPools } from './credentials-pools.js'

export const CREDENTIALS_LOGIN_SIGNAL = 'credentials.login'
export const LOGIN_TIMEOUT_MS = 10 * 60_000
export const LOGIN_HISTORY_SIZE = 20
const CALLBACK_HOST = '127.0.0.1'

export interface CredentialsLoginOptions {
  readonly pools: CredentialsPools
  readonly signals: SignalBus
  readonly clock: Clock
  readonly log: Logger
  readonly timeoutMs?: number
}

interface PendingLogin {
  readonly flowId: string
  readonly spaceId: string
  readonly providerId: string
  readonly credentialId: string | null
  readonly flow: OAuthFlow
  readonly redirectUri: string
  readonly server: ServerType
  readonly expiresAt: number
  readonly attempt: unknown
  readonly cancelTimer: () => void
  handled: boolean
}

type Settled =
  | { readonly ok: true; readonly credentialId: string }
  | { readonly ok: false; readonly error: string; readonly cause: unknown }

export class CredentialsLogin {
  private readonly flows = new Map<string, OAuthFlow>()
  private readonly pending = new Map<string, PendingLogin>()
  private readonly ended: LoginRow[] = []
  private disposed = false

  constructor(private readonly options: CredentialsLoginOptions) {}

  registerFlow(providerId: string, flow: OAuthFlow): () => void {
    if (this.flows.has(providerId)) throw new Error(`服务商 ${providerId} 已经登记了登录流程`)
    this.flows.set(providerId, flow)
    return () => {
      if (this.flows.get(providerId) !== flow) return
      this.flows.delete(providerId)
      this.cancelWaiting(providerId)
    }
  }

  accessFor(spaceId: string, providerId: string, flow: OAuthFlow, credentialId?: string): ApiKeySource {
    const { signals, clock, log } = this.options
    return new OAuthAccess({ providerId, flow, pool: this.options.pools.of(spaceId), signals, clock, log, ...(credentialId === undefined ? {} : { credentialId }) })
  }

  providers(): string[] {
    return [...this.flows.keys()].sort()
  }

  rows(): LoginRow[] {
    const waiting = [...this.pending.values()].map((login): LoginRow => ({ flowId: login.flowId, spaceId: login.spaceId, providerId: login.providerId, phase: 'pending', error: null, credentialId: null, expiresAt: login.expiresAt }))
    return [...waiting, ...this.ended]
  }

  async start(spaceId: string, providerId: string, credentialId?: string): Promise<{ flowId: string; url: string; expiresAt: number }> {
    if (this.disposed) throw new Error('登录已经关了(后端在停机)')
    const flow = this.flows.get(providerId)
    if (flow === undefined) throw new ContractError('OAUTH_NOT_SUPPORTED', `服务商 ${providerId} 不支持 OAuth 登录(支持的:${this.providers().join('、') || '没有'})`)
    const pool = this.options.pools.of(spaceId)
    const previous = credentialId === undefined ? null : await previousOf(pool, providerId, credentialId)
    this.cancelWaiting(providerId)
    const flowId = randomUUID()
    const app = new Hono()
    app.get(flow.callbackPath, async (c) => {
      const login = this.pending.get(flowId)
      if (login === undefined || login.handled) return c.html(page('这次登录已经处理过了'), 409, { connection: 'close' })
      const callback = new URL(login.redirectUri)
      callback.search = new URL(c.req.url).search
      const settled = await this.settle(login, callback)
      return c.html(page(settled.ok ? '登录完成,可以关掉这个页面' : settled.error), settled.ok ? 200 : 400, { connection: 'close' })
    })
    const { server, port } = await listen(app, flow.preferredPorts)
    const redirectUri = `http://${CALLBACK_HOST}:${port}${flow.callbackPath}`
    let begun: { readonly url: string; readonly attempt: unknown }
    try {
      begun = await flow.begin({ redirectUri, previous })
    } catch (err) {
      closeServer(server, true)
      this.options.log.warn('login begin failed', { providerId, errorName: nameOf(err) })
      throw new ContractError('LOGIN_FAILED', `开始登录失败:${reasonOf(err)}`)
    }
    if (this.disposed) {
      closeServer(server, true)
      throw new Error('登录已经关了(后端在停机)')
    }
    this.cancelWaiting(providerId)
    const timeoutMs = this.options.timeoutMs ?? LOGIN_TIMEOUT_MS
    const expiresAt = this.options.clock.now() + timeoutMs
    const cancelTimer = this.options.clock.setTimeout(() => this.expire(flowId), timeoutMs)
    this.pending.set(flowId, { flowId, spaceId, providerId, credentialId: credentialId ?? null, flow, redirectUri, server, expiresAt, attempt: begun.attempt, cancelTimer, handled: false })
    this.options.log.info('login phase', { flowId, spaceId, providerId, phase: 'pending' })
    this.emit({ flowId, spaceId, providerId, phase: 'pending', error: null, credentialId: null })
    return { flowId, url: begun.url, expiresAt }
  }

  async complete(flowId: string, callbackUrl: string): Promise<{ ok: true }> {
    const login = this.pending.get(flowId)
    if (login === undefined || login.handled) throw new ContractError('LOGIN_FLOW_NOT_FOUND', `没有在等回调的这次登录:${flowId}(已经处理过、过期或取消了)`)
    if (!URL.canParse(callbackUrl)) throw new ContractError('LOGIN_FAILED', '贴进来的不是一个完整的网址(要浏览器地址栏里整段回调地址)')
    const settled = await this.settle(login, new URL(callbackUrl))
    if (settled.ok) return { ok: true }
    if (settled.cause instanceof ContractError) throw settled.cause
    throw new ContractError('LOGIN_FAILED', settled.error)
  }

  cancel(flowId: string): { cancelled: boolean } {
    const login = this.pending.get(flowId)
    if (login === undefined || login.handled) return { cancelled: false }
    this.end(login, 'cancelled', null, null)
    return { cancelled: true }
  }

  async logout(spaceId: string, id: string): Promise<{ card: OAuthCard; remoteRevoked: boolean }> {
    const pool = this.options.pools.of(spaceId)
    const entry = await pool.oauthEntry(id)
    const remoteRevoked = await this.revokeRemotely(entry)
    const card = await pool.setToken(id, null)
    this.options.log.info('logged out', { spaceId, providerId: entry.providerId, credentialId: id, remoteRevoked })
    return { card, remoteRevoked }
  }

  closeSpace(spaceId: string): void {
    for (const login of [...this.pending.values()]) {
      if (login.spaceId === spaceId && !login.handled) this.end(login, 'cancelled', null, null)
    }
    this.ended.splice(0, this.ended.length, ...this.ended.filter((row) => row.spaceId !== spaceId))
  }

  dispose(): void {
    this.disposed = true
    for (const login of [...this.pending.values()]) this.end(login, 'cancelled', null, null)
  }

  private async revokeRemotely(entry: OAuthEntry): Promise<boolean> {
    const flow = this.flows.get(entry.providerId)
    if (entry.token === null || flow?.revoke === undefined) return false
    try {
      await flow.revoke({ account: entry.account, registration: entry.registration, token: entry.token })
      return true
    } catch (err) {
      this.options.log.warn('logout revoke failed', { providerId: entry.providerId, credentialId: entry.id, errorName: nameOf(err) })
      return false
    }
  }

  private cancelWaiting(providerId: string): void {
    for (const login of [...this.pending.values()]) {
      if (login.providerId === providerId && !login.handled) this.end(login, 'cancelled', null, null)
    }
  }

  private expire(flowId: string): void {
    const login = this.pending.get(flowId)
    if (login !== undefined && !login.handled) this.end(login, 'expired', null, null)
  }

  private async settle(login: PendingLogin, callback: URL): Promise<Settled> {
    login.handled = true
    login.cancelTimer()
    try {
      const grant = await login.flow.finish(callback, login.attempt)
      const card = await this.options.pools.of(login.spaceId).saveLogin(login.providerId, grant, login.credentialId ?? undefined)
      this.end(login, 'completed', null, card.id)
      return { ok: true, credentialId: card.id }
    } catch (err) {
      const error = reasonOf(err)
      if (!(err instanceof OAuthFlowError) && !(err instanceof ContractError)) this.options.log.warn('login finish failed', { flowId: login.flowId, providerId: login.providerId, errorName: nameOf(err) })
      this.end(login, 'failed', error, null)
      return { ok: false, error, cause: err }
    }
  }

  private end(login: PendingLogin, phase: Exclude<LoginPhase, 'pending'>, error: string | null, credentialId: string | null): void {
    login.handled = true
    login.cancelTimer()
    this.pending.delete(login.flowId)
    closeServer(login.server, phase !== 'completed' && phase !== 'failed')
    this.ended.unshift({ flowId: login.flowId, spaceId: login.spaceId, providerId: login.providerId, phase, error, credentialId, expiresAt: login.expiresAt })
    this.ended.splice(LOGIN_HISTORY_SIZE)
    this.options.log.info('login phase', { flowId: login.flowId, spaceId: login.spaceId, providerId: login.providerId, phase })
    this.emit({ flowId: login.flowId, spaceId: login.spaceId, providerId: login.providerId, phase, error, credentialId })
  }

  private emit(signal: LoginSignal): void {
    this.options.signals.emit(CREDENTIALS_LOGIN_SIGNAL, signal)
  }
}

async function previousOf(pool: CredentialsPool, providerId: string, credentialId: string): Promise<OAuthPrevious> {
  const entry = await pool.oauthEntry(credentialId)
  if (entry.providerId !== providerId) throw new ContractError('CREDENTIAL_NOT_FOUND', `${providerId} 没有这条凭证:${credentialId}(它是 ${entry.providerId} 的)`)
  return { account: entry.account, registration: entry.registration, idToken: entry.token?.idToken ?? null }
}

async function listen(app: Hono, preferredPorts: readonly number[]): Promise<{ server: ServerType; port: number }> {
  for (const port of preferredPorts) {
    try {
      return await bind(app, port)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' && (err as NodeJS.ErrnoException).code !== 'EACCES') throw err
    }
  }
  return bind(app, 0)
}

function bind(app: Hono, port: number): Promise<{ server: ServerType; port: number }> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, hostname: CALLBACK_HOST, port }, (info: AddressInfo) => resolve({ server, port: info.port }))
    server.once('error', reject)
  })
}

function closeServer(server: ServerType, dropConnections: boolean): void {
  server.close()
  if ('closeIdleConnections' in server) server.closeIdleConnections()
  if (dropConnections && 'closeAllConnections' in server) server.closeAllConnections()
}

function reasonOf(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

function nameOf(err: unknown): string {
  return err instanceof Error ? err.name : typeof err
}

function page(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>onething 登录</title></head><body><p>${escaped}</p></body></html>`
}
