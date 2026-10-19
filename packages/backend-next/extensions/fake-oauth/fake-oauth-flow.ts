import { randomUUID } from 'node:crypto'
import { OAuthFlowError, OAuthRefreshError, type ExtensionApi, type OAuthCredential, type OAuthFlow, type OAuthGrant, type OAuthPrevious, type OAuthTokenSet } from '@onething/backend-next/extension'

export interface FakeOAuthAttempt {
  readonly state: string
  readonly redirectUri: string
}

interface TokenAnswer {
  readonly access_token?: unknown
  readonly refresh_token?: unknown
  readonly expires_in?: unknown
  readonly sub?: unknown
  readonly email?: unknown
  readonly error?: unknown
}

export class FakeOAuthFlow implements OAuthFlow<FakeOAuthAttempt> {
  readonly callbackPath = '/callback'
  readonly preferredPorts: readonly number[] = []

  constructor(private readonly issuer: string, private readonly clock: ExtensionApi['clock'], private readonly fetchImpl: typeof fetch = fetch) {}

  async begin(input: { readonly redirectUri: string; readonly previous: OAuthPrevious | null }): Promise<{ readonly url: string; readonly attempt: FakeOAuthAttempt }> {
    const state = randomUUID()
    const url = new URL(`${this.issuer}/authorize`)
    url.searchParams.set('redirect_uri', input.redirectUri)
    url.searchParams.set('state', state)
    if (input.previous !== null) url.searchParams.set('login_hint', input.previous.account.email ?? input.previous.account.subject)
    return { url: url.toString(), attempt: { state, redirectUri: input.redirectUri } }
  }

  async finish(callback: URL, attempt: FakeOAuthAttempt): Promise<OAuthGrant> {
    if (callback.searchParams.get('state') !== attempt.state) throw new OAuthFlowError('回调里的 state 对不上,这次登录作废了,重新登录一次')
    const denied = callback.searchParams.get('error')
    if (denied !== null) throw new OAuthFlowError(`授权服务器拒绝了这次登录:${denied}`)
    const code = callback.searchParams.get('code')
    if (code === null) throw new OAuthFlowError('回调里没有授权码')
    const response = await this.postForm('/token', { grant_type: 'authorization_code', code, redirect_uri: attempt.redirectUri }).catch(() => null)
    if (response === null) throw new OAuthFlowError('连不上授权服务器,换令牌没成')
    const answer = await readAnswer(response)
    if (!response.ok) throw new OAuthFlowError(`换令牌没成:授权服务器答 ${response.status}${typeof answer.error === 'string' ? ` ${answer.error}` : ''}`)
    if (typeof answer.sub !== 'string' || answer.sub.length === 0) throw new OAuthFlowError('授权服务器没答账号(sub)')
    return {
      account: { subject: answer.sub, ...(typeof answer.email === 'string' ? { email: answer.email } : {}) },
      registration: { issuer: this.issuer },
      token: this.tokenOf(answer, undefined),
    }
  }

  async refresh(credential: OAuthCredential): Promise<OAuthTokenSet> {
    const refreshToken = credential.token.refreshToken
    if (refreshToken === undefined) throw new OAuthRefreshError('dead', '这条登录没有刷新令牌')
    const response = await this.postForm('/token', { grant_type: 'refresh_token', refresh_token: refreshToken }).catch(() => null)
    if (response === null) throw new OAuthRefreshError('transient', '连不上授权服务器')
    if (response.status >= 500) throw new OAuthRefreshError('transient', `授权服务器答 ${response.status}`)
    const answer = await readAnswer(response)
    if (!response.ok) throw new OAuthRefreshError('dead', `刷新令牌被拒:${response.status}${typeof answer.error === 'string' ? ` ${answer.error}` : ''}`)
    return this.tokenOf(answer, refreshToken)
  }

  async revoke(credential: OAuthCredential): Promise<void> {
    const response = await this.postForm('/revoke', { token: credential.token.refreshToken ?? credential.token.accessToken, token_type_hint: credential.token.refreshToken === undefined ? 'access_token' : 'refresh_token' })
    if (!response.ok) throw new Error(`撤销没成:授权服务器答 ${response.status}`)
  }

  private tokenOf(answer: TokenAnswer, previousRefreshToken: string | undefined): OAuthTokenSet {
    if (typeof answer.access_token !== 'string' || answer.access_token.length === 0) throw new OAuthFlowError('授权服务器没答访问令牌')
    const refreshToken = typeof answer.refresh_token === 'string' && answer.refresh_token.length > 0 ? answer.refresh_token : previousRefreshToken
    const expiresIn = typeof answer.expires_in === 'number' ? answer.expires_in : 3600
    return { accessToken: answer.access_token, ...(refreshToken === undefined ? {} : { refreshToken }), expiresAt: this.clock.now() + expiresIn * 1000, scopes: [] }
  }

  private postForm(pathname: string, fields: Readonly<Record<string, string>>): Promise<Response> {
    return this.fetchImpl(`${this.issuer}${pathname}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() })
  }
}

async function readAnswer(response: Response): Promise<TokenAnswer> {
  const body: unknown = await response.json().catch(() => null)
  return typeof body === 'object' && body !== null ? body : {}
}
