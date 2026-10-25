import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { ProviderHttpError, type ApiKeySource } from '@onething/backend-next/provider'
import type { SignalBus } from '@onething/backend-next/signal'
import type { OAuthEntry } from './credentials-entry.js'
import { OAuthRefreshError, type OAuthFlow, type OAuthTokenSet } from './credentials-oauth.js'
import type { CredentialsPool } from './credentials-pool.js'

export const OAUTH_REFRESH_SKEW_MS = 5 * 60_000
export const CREDENTIALS_LOGIN_REQUIRED_SIGNAL = 'credentials.loginRequired'

export interface OAuthAccessOptions {
  readonly providerId: string
  readonly flow: OAuthFlow
  readonly pool: CredentialsPool
  readonly signals: SignalBus
  readonly clock: Clock
  readonly log: Logger
  readonly credentialId?: string
}

interface SignedIn {
  readonly entry: OAuthEntry
  readonly token: OAuthTokenSet
}

export class OAuthAccess implements ApiKeySource {
  private readonly refreshing = new Map<string, Promise<string>>()
  private lastHandedOut: string | null = null
  private rejectedToken: string | null = null

  constructor(private readonly options: OAuthAccessOptions) {}

  async current(): Promise<string> {
    const signedIn = await this.signedIn(this.options.credentialId)
    if (signedIn === null) throw this.notSignedIn()
    const accessToken = this.needsRefresh(signedIn.token) ? await this.refreshOnce(signedIn.entry.id) : signedIn.token.accessToken
    this.lastHandedOut = accessToken
    return accessToken
  }

  rejected(): void {
    this.rejectedToken = this.lastHandedOut
  }

  private needsRefresh(token: OAuthTokenSet): boolean {
    return token.accessToken === this.rejectedToken || token.expiresAt - this.options.clock.now() <= OAUTH_REFRESH_SKEW_MS
  }

  private refreshOnce(credentialId: string): Promise<string> {
    const running = this.refreshing.get(credentialId)
    if (running !== undefined) return running
    const run = this.refresh(credentialId).finally(() => { this.refreshing.delete(credentialId) })
    this.refreshing.set(credentialId, run)
    return run
  }

  private async refresh(credentialId: string): Promise<string> {
    const signedIn = await this.signedIn(credentialId)
    if (signedIn === null) throw this.notSignedIn()
    const { entry, token } = signedIn
    if (!this.needsRefresh(token)) return token.accessToken
    const expired = token.expiresAt <= this.options.clock.now()
    if (token.refreshToken === undefined) {
      if (expired) return this.loginDead(entry)
      return token.accessToken
    }
    let next: OAuthTokenSet
    try {
      next = await this.options.flow.refresh({ account: entry.account, registration: entry.registration, token })
    } catch (err) {
      return this.refreshFailed(entry, token, err)
    }
    await this.options.pool.setToken(entry.id, next)
    this.options.log.info('oauth token refreshed', { providerId: this.options.providerId, credentialId: entry.id })
    return next.accessToken
  }

  private async refreshFailed(entry: OAuthEntry, token: OAuthTokenSet, err: unknown): Promise<string> {
    if (err instanceof OAuthRefreshError && err.kind === 'dead') return this.loginDead(entry)
    const expired = token.expiresAt <= this.options.clock.now()
    this.options.log.warn('oauth token refresh failed', { providerId: this.options.providerId, credentialId: entry.id, expired, errorName: err instanceof Error ? err.name : typeof err })
    if (!expired) return token.accessToken
    throw new ProviderHttpError(this.options.providerId, 503, '登录令牌已过期,刷新暂时没成(连不上授权服务器或它出错了),稍后再试')
  }

  private async loginDead(entry: OAuthEntry): Promise<never> {
    await this.options.pool.setToken(entry.id, null)
    this.options.log.warn('oauth login expired', { providerId: this.options.providerId, credentialId: entry.id })
    this.options.signals.emit(CREDENTIALS_LOGIN_REQUIRED_SIGNAL, { providerId: this.options.providerId, credentialId: entry.id, spaceId: this.options.pool.spaceId })
    throw new ProviderHttpError(this.options.providerId, 401, `登录已失效,请重新登录:onething-next login ${this.options.providerId}`)
  }

  private async signedIn(credentialId?: string): Promise<SignedIn | null> {
    for (const entry of await this.options.pool.forProvider(this.options.providerId)) {
      if (entry.kind !== 'oauth' || entry.token === null) continue
      if (credentialId !== undefined && entry.id !== credentialId) continue
      return { entry, token: entry.token }
    }
    return null
  }

  private notSignedIn(): ProviderHttpError {
    return new ProviderHttpError(this.options.providerId, 401, `没有登录这家服务商:onething-next login ${this.options.providerId}`)
  }
}
