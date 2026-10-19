import { createHash } from 'node:crypto'
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from 'jose'

export const FAKE_AUTHORIZE = 'https://auth.openai.com/api/accounts/authorize'
export const FAKE_TOKEN = 'https://auth.openai.com/api/accounts/oauth/token'
export const FAKE_REVOKE = 'https://auth.openai.com/api/accounts/oauth/revoke'
const ISSUER = 'https://auth.openai.com'
const JWKS = 'https://auth.openai.com/.well-known/jwks.json'
const KEY_ID = 'fake-signing-key'
export const FULL_SCOPE = 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke'

export interface FakeAuthRequest {
  readonly method: string
  readonly url: string
  readonly form: Readonly<Record<string, string>>
}

export interface FakeReply {
  readonly status: number
  readonly body: unknown
}

export interface IdTokenTwist {
  readonly aud?: string
  readonly nonce?: string
  readonly signedBy?: 'stranger'
}

interface IssuedCode {
  readonly nonce: string
  readonly challenge: string
  readonly redirectUri: string
}

export class FakeOpenAIAuth {
  readonly requests: FakeAuthRequest[] = []
  readonly replies: Array<FakeReply | 'network'> = []
  idTokenTwist: IdTokenTwist = {}
  grantedScope = FULL_SCOPE
  refreshIdToken = false
  private readonly codes = new Map<string, IssuedCode>()
  private issued = 0

  private constructor(private readonly signing: CryptoKey, private readonly stranger: CryptoKey, private readonly jwk: Record<string, unknown>) {}

  static async create(): Promise<FakeOpenAIAuth> {
    const signing = await generateKeyPair('RS256')
    const stranger = await generateKeyPair('RS256')
    return new FakeOpenAIAuth(signing.privateKey, stranger.privateKey, { ...(await exportJWK(signing.publicKey)), kid: KEY_ID, alg: 'RS256', use: 'sig' })
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? 'GET'
    const form = Object.fromEntries(new URLSearchParams(typeof init?.body === 'string' || init?.body instanceof URLSearchParams ? init.body : ''))
    this.requests.push({ method, url, form })
    if (url === `${ISSUER}/.well-known/openid-configuration`) return json(200, metadata())
    if (url === JWKS) return json(200, { keys: [this.jwk] })
    const reply = method === 'POST' ? this.replies.shift() : undefined
    if (reply === 'network') throw new TypeError('fetch failed')
    if (reply !== undefined) return json(reply.status, reply.body)
    if (method === 'POST' && url === FAKE_TOKEN && form.grant_type === 'authorization_code') return json(200, await this.tokens(form.client_id, this.codes.get(form.code)?.nonce, true))
    if (method === 'POST' && url === FAKE_TOKEN && form.grant_type === 'refresh_token') return json(200, await this.tokens(form.client_id, undefined, this.refreshIdToken))
    if (method === 'POST' && url === FAKE_REVOKE) return new Response(null, { status: 200 })
    return new Response('not found', { status: 404 })
  }

  authorize(authorizationUrl: string, outcome: { readonly clientId?: string; readonly error?: string } = {}): URL {
    const asked = new URL(authorizationUrl)
    const callback = new URL(asked.searchParams.get('redirect_uri') ?? '')
    callback.searchParams.set('state', asked.searchParams.get('state') ?? '')
    if (outcome.error !== undefined) {
      callback.searchParams.set('error', outcome.error)
      return callback
    }
    const code = `code-${this.codes.size + 1}`
    this.codes.set(code, { nonce: asked.searchParams.get('nonce') ?? '', challenge: asked.searchParams.get('code_challenge') ?? '', redirectUri: callback.href })
    callback.searchParams.set('code', code)
    callback.searchParams.set('scope', this.grantedScope)
    if (outcome.clientId !== undefined) callback.searchParams.set('client_id', outcome.clientId)
    return callback
  }

  tokenRequests(): FakeAuthRequest[] {
    return this.requests.filter((request) => request.url === FAKE_TOKEN)
  }

  challengeFor(code: string): string | undefined {
    return this.codes.get(code)?.challenge
  }

  async idToken(aud: string, nonce: string | undefined): Promise<string> {
    const twist = this.idTokenTwist
    const claims = { email: 'u@example.test', ...(nonce === undefined && twist.nonce === undefined ? {} : { nonce: twist.nonce ?? nonce }) }
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
      .setIssuer(ISSUER)
      .setSubject('user-1')
      .setAudience(twist.aud ?? aud)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(twist.signedBy === 'stranger' ? this.stranger : this.signing)
  }

  private async tokens(clientId: string | undefined, nonce: string | undefined, withIdToken: boolean): Promise<Record<string, unknown>> {
    this.issued += 1
    return {
      access_token: `at-${this.issued}`,
      refresh_token: `rt-${this.issued}`,
      ...(withIdToken ? { id_token: await this.idToken(clientId ?? '', nonce) } : {}),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: this.grantedScope,
      earliest_refresh_at: 0,
    }
  }
}

export function s256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

function metadata(): Record<string, unknown> {
  return {
    issuer: ISSUER,
    authorization_endpoint: FAKE_AUTHORIZE,
    token_endpoint: FAKE_TOKEN,
    revocation_endpoint: FAKE_REVOKE,
    jwks_uri: JWKS,
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
    id_token_signing_alg_values_supported: ['RS256'],
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}
