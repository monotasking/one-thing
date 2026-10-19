import * as client from 'openid-client'
import { OAuthFlowError, OAuthRefreshError, type ExtensionApi, type OAuthCredential, type OAuthFlow, type OAuthGrant, type OAuthPrevious, type OAuthTokenSet } from '@onething/backend-next/extension'

export const CHATGPT_ISSUER = 'https://auth.openai.com'
export const CHATGPT_RESOURCE = 'https://api.openai.com/v1'
export const DYNAMIC_AGENT_CLIENT = 'dynamic_agent_client'
export const CHATGPT_AGENT_NAME = 'onething'
export const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct'
export const CHATGPT_SCOPES: readonly string[] = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', CHATGPT_PLAN_SCOPE]
export const CHATGPT_DEAD_REFRESH_ERRORS: ReadonlySet<string> = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused', 'invalid_client'])
const ACCESS_TOKEN_SECONDS = 3600

export interface ChatGPTSignInAttempt {
  readonly codeVerifier: string
  readonly state: string
  readonly nonce: string
  readonly redirectUri: string
  readonly clientId: string | null
}

export class ChatGPTSignIn implements OAuthFlow<ChatGPTSignInAttempt> {
  readonly callbackPath = '/auth/callback'
  readonly preferredPorts: readonly number[] = [1455]
  private discovered: Promise<client.ServerMetadata> | null = null

  constructor(private readonly hostId: string, private readonly clock: ExtensionApi['clock'], private readonly fetchImpl: typeof fetch = fetch) {}

  async begin(input: { readonly redirectUri: string; readonly previous: OAuthPrevious | null }): Promise<{ readonly url: string; readonly attempt: ChatGPTSignInAttempt }> {
    const clientId = input.previous === null ? null : registeredClientId(input.previous.registration)
    if (input.previous !== null && clientId === null) throw new OAuthFlowError('这条凭证没有记下 ChatGPT 签发的 client id,不能按它重新登录;不带 --account 再登录一次')
    const config = await this.configFor(clientId ?? DYNAMIC_AGENT_CLIENT).catch((err: unknown) => { throw unreachable(err) })
    const codeVerifier = client.randomPKCECodeVerifier()
    const state = client.randomState()
    const nonce = client.randomNonce()
    const parameters: Record<string, string> = {
      response_type: 'code',
      redirect_uri: input.redirectUri,
      scope: CHATGPT_SCOPES.join(' '),
      resource: CHATGPT_RESOURCE,
      ext_agent_host_id: this.hostId,
      state,
      nonce,
      code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: 'S256',
    }
    if (input.previous === null) parameters.agent_name_hint = CHATGPT_AGENT_NAME
    if (input.previous?.idToken) parameters.id_token_hint = input.previous.idToken
    if (input.previous?.account.email !== undefined) parameters.login_hint = input.previous.account.email
    const url = client.buildAuthorizationUrl(config, parameters)
    return { url: url.href, attempt: { codeVerifier, state, nonce, redirectUri: input.redirectUri, clientId } }
  }

  async finish(callback: URL, attempt: ChatGPTSignInAttempt): Promise<OAuthGrant> {
    const response = new URL(attempt.redirectUri)
    response.search = callback.search
    const denied = response.searchParams.has('error')
    const clientId = denied ? attempt.clientId ?? DYNAMIC_AGENT_CLIENT : issuedClientId(response, attempt)
    const config = await this.configFor(clientId).catch((err: unknown) => { throw unreachable(err) })
    const checks = { pkceCodeVerifier: attempt.codeVerifier, expectedState: attempt.state, expectedNonce: attempt.nonce, idTokenExpected: true }
    const tokens = await client.authorizationCodeGrant(config, response, checks, { resource: CHATGPT_RESOURCE }).catch((err: unknown) => { throw signInFailure(err) })
    const claims = tokens.claims()
    if (claims === undefined) throw new OAuthFlowError('授权服务器没有答 ID 令牌,认不出是哪个账号,这次登录作废了')
    const scopes = scopesOf(tokens.scope)
    if (!scopes.includes(CHATGPT_PLAN_SCOPE)) throw new OAuthFlowError('登录成功但没有勾选允许使用 ChatGPT 订阅额度,重新登录时勾上')
    return {
      account: { subject: claims.sub, ...(typeof claims.email === 'string' && claims.email.length > 0 ? { email: claims.email } : {}) },
      registration: { clientId },
      token: {
        accessToken: tokens.access_token,
        ...(tokens.refresh_token === undefined ? {} : { refreshToken: tokens.refresh_token }),
        ...(tokens.id_token === undefined ? {} : { idToken: tokens.id_token }),
        expiresAt: this.expiresAt(tokens.expires_in),
        scopes,
      },
    }
  }

  async refresh(credential: OAuthCredential): Promise<OAuthTokenSet> {
    const clientId = registeredClientId(credential.registration)
    if (clientId === null) throw new OAuthRefreshError('dead', '这条凭证没有记下 ChatGPT 签发的 client id,只能重新登录')
    const refreshToken = credential.token.refreshToken
    if (refreshToken === undefined) throw new OAuthRefreshError('dead', '这条登录没有刷新令牌,只能重新登录')
    const tokens = await this.configFor(clientId)
      .then((config) => client.refreshTokenGrant(config, refreshToken, { resource: CHATGPT_RESOURCE }))
      .catch(async (err: unknown) => { throw await refreshFailure(err) })
    const idToken = tokens.id_token ?? credential.token.idToken
    return {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? refreshToken,
      ...(idToken === undefined ? {} : { idToken }),
      expiresAt: this.expiresAt(tokens.expires_in),
      scopes: tokens.scope === undefined ? [...credential.token.scopes] : scopesOf(tokens.scope),
    }
  }

  async revoke(credential: OAuthCredential): Promise<void> {
    const clientId = registeredClientId(credential.registration)
    const refreshToken = credential.token.refreshToken
    if (clientId === null || refreshToken === undefined) throw new Error('没有签发的 client id 或刷新令牌,撤销不了远端的会话')
    await client.tokenRevocation(await this.configFor(clientId), refreshToken, { token_type_hint: 'refresh_token' })
  }

  private async configFor(clientId: string): Promise<client.Configuration> {
    const config = new client.Configuration(await this.serverMetadata(), clientId, undefined, client.None())
    config[client.customFetch] = this.fetchImpl
    client.enableNonRepudiationChecks(config)
    return config
  }

  private serverMetadata(): Promise<client.ServerMetadata> {
    if (this.discovered === null) {
      const discovering = client.discovery(new URL(CHATGPT_ISSUER), DYNAMIC_AGENT_CLIENT, undefined, client.None(), { [client.customFetch]: this.fetchImpl }).then((config) => config.serverMetadata())
      discovering.catch(() => { if (this.discovered === discovering) this.discovered = null })
      this.discovered = discovering
    }
    return this.discovered
  }

  private expiresAt(expiresIn: number | undefined): number {
    return this.clock.now() + (expiresIn ?? ACCESS_TOKEN_SECONDS) * 1000
  }
}

function registeredClientId(registration: Readonly<Record<string, string>>): string | null {
  const clientId = registration.clientId
  return typeof clientId === 'string' && clientId.length > 0 && clientId !== DYNAMIC_AGENT_CLIENT ? clientId : null
}

function issuedClientId(response: URL, attempt: ChatGPTSignInAttempt): string {
  const issued = response.searchParams.get('client_id')
  if (attempt.clientId !== null) {
    if (issued !== null && issued !== attempt.clientId) throw new OAuthFlowError('回调带回的 client id 和这个账号登记的不一样,没有换令牌;这次登录作废了')
    return attempt.clientId
  }
  if (issued === null || issued.length === 0 || issued === DYNAMIC_AGENT_CLIENT) throw new OAuthFlowError('回调里没有 ChatGPT 签发的 client id,登记没完成;重新登录一次')
  return issued
}

function scopesOf(scope: string | undefined): string[] {
  return (scope ?? '').split(' ').filter((item) => item.length > 0)
}

function unreachable(err: unknown): OAuthFlowError {
  return new OAuthFlowError(`连不上 OpenAI 授权服务器(${CHATGPT_ISSUER}),没取到它的端点与签名钥匙:${reasonOf(err)}`)
}

function signInFailure(err: unknown): unknown {
  if (err instanceof client.AuthorizationResponseError) {
    if (err.error === 'access_denied') return new OAuthFlowError('在浏览器里拒绝了授权(或没有同意),这次登录没成;要用 ChatGPT 订阅额度就重新登录并同意')
    return new OAuthFlowError(`授权服务器拒绝了这次登录:${err.error}${err.error_description === undefined ? '' : `(${err.error_description})`}`)
  }
  if (err instanceof client.ResponseBodyError) {
    if (err.error === 'invalid_grant') return new OAuthFlowError('授权码换令牌被拒(invalid_grant):授权码过期或用过了,重新登录一次')
    return new OAuthFlowError(`授权码换令牌被拒:${err.error}`)
  }
  if (err instanceof client.ClientError) return new OAuthFlowError(`登录回来的结果没通过校验,这次登录作废了:${reasonOf(err.cause instanceof Error ? err.cause : err)}`)
  if (err instanceof TypeError) return new OAuthFlowError(`连不上 OpenAI 授权服务器,换令牌没成:${err.message}`)
  return err
}

async function refreshFailure(err: unknown): Promise<OAuthRefreshError> {
  const code = await oauthErrorCode(err)
  if (code !== null && CHATGPT_DEAD_REFRESH_ERRORS.has(code)) return new OAuthRefreshError('dead', `刷新令牌不能用了(${code}),要重新登录`)
  return new OAuthRefreshError('transient', code === null ? `刷新没成(连不上授权服务器或它出错了):${reasonOf(err)}` : `刷新没成(${code})`)
}

async function oauthErrorCode(err: unknown): Promise<string | null> {
  if (err instanceof client.ResponseBodyError) return err.error
  if (!(err instanceof client.ClientError) || !(err.cause instanceof Response) || err.cause.status >= 500) return null
  const body: unknown = await err.cause.json().catch(() => null)
  if (typeof body !== 'object' || body === null || !('error' in body)) return null
  const error: unknown = body.error
  if (typeof error === 'string') return error
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') return error.code
  return null
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
