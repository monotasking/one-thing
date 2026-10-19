export interface OAuthAccount {
  readonly subject: string
  readonly email?: string
}

export interface OAuthTokenSet {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly idToken?: string
  readonly expiresAt: number
  readonly scopes: readonly string[]
}

export interface OAuthGrant {
  readonly account: OAuthAccount
  readonly registration: Readonly<Record<string, string>>
  readonly token: OAuthTokenSet
}

export interface OAuthPrevious {
  readonly account: OAuthAccount
  readonly registration: Readonly<Record<string, string>>
  readonly idToken: string | null
}

export interface OAuthCredential {
  readonly account: OAuthAccount
  readonly registration: Readonly<Record<string, string>>
  readonly token: OAuthTokenSet
}

export interface OAuthFlow<Attempt = unknown> {
  readonly callbackPath: string
  readonly preferredPorts: readonly number[]
  begin(input: { readonly redirectUri: string; readonly previous: OAuthPrevious | null }): Promise<{ readonly url: string; readonly attempt: Attempt }>
  finish(callback: URL, attempt: Attempt): Promise<OAuthGrant>
  refresh(credential: OAuthCredential): Promise<OAuthTokenSet>
  revoke?(credential: OAuthCredential): Promise<void>
}

export class OAuthFlowError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OAuthFlowError'
  }
}

export type OAuthRefreshFailure = 'dead' | 'transient'

export class OAuthRefreshError extends Error {
  constructor(readonly kind: OAuthRefreshFailure, message: string) {
    super(message)
    this.name = 'OAuthRefreshError'
  }
}
