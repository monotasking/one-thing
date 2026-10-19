import { beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { OAuthFlowError, OAuthRefreshError, type OAuthCredential } from '@onething/backend-next/extension'
import { CHATGPT_DEAD_REFRESH_ERRORS, ChatGPTSignIn } from '../chatgpt-sign-in.js'
import { FAKE_AUTHORIZE, FAKE_REVOKE, FAKE_TOKEN, FULL_SCOPE, FakeOpenAIAuth, s256 } from './chatgpt-fake-openai-auth.js'

const HOST_ID = 'urn:uuid:4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const REDIRECT = 'http://127.0.0.1:1455/auth/callback'
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'

let auth: FakeOpenAIAuth
let clock: ManualClock
let flow: ChatGPTSignIn

beforeEach(async () => {
  auth = await FakeOpenAIAuth.create()
  clock = createManualClock(50_000)
  flow = new ChatGPTSignIn(HOST_ID, clock, auth.fetch)
})

const previous = (idToken: string | null = 'id-old') => ({ account: { subject: 'user-1', email: 'u@example.test' }, registration: { clientId: 'oaiapp_x' }, idToken })

const credential = (token: Partial<OAuthCredential['token']> = {}): OAuthCredential => ({
  account: { subject: 'user-1', email: 'u@example.test' },
  registration: { clientId: 'oaiapp_x' },
  token: { accessToken: 'at-old', refreshToken: 'rt-old', idToken: 'id-old', expiresAt: 0, scopes: FULL_SCOPE.split(' '), ...token },
})

const paramsOf = (url: string): Record<string, string> => Object.fromEntries(new URL(url).searchParams)

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(() => null, (err: unknown) => err)
}

describe('ChatGPT 登录流程(Sign in with ChatGPT,假授权服务器)', () => {
  it('回调路径 /auth/callback、先试 1455 端口', () => {
    expect([flow.callbackPath, flow.preferredPorts]).toEqual(['/auth/callback', [1455]])
  })

  it('新登记:授权地址带 dynamic_agent_client、agent_name_hint=onething、主机标识、resource、S256 challenge、两组 scope;回调带 oaiapp_x → 用 oaiapp_x 换令牌,verifier 对得上 challenge、带同一个 redirect_uri 与 resource、没有密钥;答的 grant 记 oaiapp_x 与验过的 sub / 邮箱', async () => {
    const begun = await flow.begin({ redirectUri: REDIRECT, previous: null })
    const url = new URL(begun.url)
    expect(`${url.origin}${url.pathname}`).toBe(FAKE_AUTHORIZE)
    const asked = paramsOf(begun.url)
    expect(asked).toEqual({
      response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES, resource: 'https://api.openai.com/v1', ext_agent_host_id: HOST_ID,
      state: begun.attempt.state, nonce: begun.attempt.nonce, code_challenge: s256(begun.attempt.codeVerifier), code_challenge_method: 'S256',
      agent_name_hint: 'onething', client_id: 'dynamic_agent_client',
    })
    expect(begun.attempt).toMatchObject({ redirectUri: REDIRECT, clientId: null })
    const grant = await flow.finish(auth.authorize(begun.url, { clientId: 'oaiapp_x' }), begun.attempt)
    const exchanges = auth.tokenRequests()
    expect(exchanges).toHaveLength(1)
    expect(exchanges[0].method).toBe('POST')
    expect(exchanges[0].form).toEqual({ grant_type: 'authorization_code', code: 'code-1', code_verifier: begun.attempt.codeVerifier, redirect_uri: REDIRECT, resource: 'https://api.openai.com/v1', client_id: 'oaiapp_x' })
    expect(s256(exchanges[0].form.code_verifier)).toBe(auth.challengeFor('code-1'))
    expect(grant).toEqual({
      account: { subject: 'user-1', email: 'u@example.test' },
      registration: { clientId: 'oaiapp_x' },
      token: { accessToken: 'at-1', refreshToken: 'rt-1', idToken: expect.any(String), expiresAt: 50_000 + 3_600_000, scopes: FULL_SCOPE.split(' ') },
    })
    expect(auth.requests.filter((request) => request.form.client_id === 'dynamic_agent_client')).toEqual([])
  })

  it('重新登录:用存着的 client id、不带 agent_name_hint,带主机标识、id_token_hint 与 login_hint;回调没带 client id 照样用存着的那个换令牌;回调带了别的 client id → 拒,不换令牌', async () => {
    const begun = await flow.begin({ redirectUri: REDIRECT, previous: previous() })
    const asked = paramsOf(begun.url)
    expect(asked).toMatchObject({ client_id: 'oaiapp_x', ext_agent_host_id: HOST_ID, id_token_hint: 'id-old', login_hint: 'u@example.test', scope: SCOPES, resource: 'https://api.openai.com/v1' })
    expect('agent_name_hint' in asked).toBe(false)
    expect(begun.attempt.clientId).toBe('oaiapp_x')
    const grant = await flow.finish(auth.authorize(begun.url), begun.attempt)
    expect(grant.registration).toEqual({ clientId: 'oaiapp_x' })
    expect(auth.tokenRequests().map((request) => request.form.client_id)).toEqual(['oaiapp_x'])
    const again = await flow.begin({ redirectUri: REDIRECT, previous: previous(null) })
    expect('id_token_hint' in paramsOf(again.url)).toBe(false)
    const mismatch = await rejection(flow.finish(auth.authorize(again.url, { clientId: 'oaiapp_other' }), again.attempt))
    expect(mismatch).toBeInstanceOf(OAuthFlowError)
    expect(String((mismatch as Error).message)).toContain('client id 和这个账号登记的不一样')
    expect(auth.tokenRequests()).toHaveLength(1)
  })

  it('新登记的回调没带签发的 client id → 登记没完成,不换令牌;access_denied → OAuthFlowError 一句人话,也不换令牌', async () => {
    const begun = await flow.begin({ redirectUri: REDIRECT, previous: null })
    const incomplete = await rejection(flow.finish(auth.authorize(begun.url), begun.attempt))
    expect(incomplete).toBeInstanceOf(OAuthFlowError)
    expect(String((incomplete as Error).message)).toContain('登记没完成')
    const denied = await rejection(flow.finish(auth.authorize(begun.url, { error: 'access_denied' }), begun.attempt))
    expect(denied).toBeInstanceOf(OAuthFlowError)
    expect(String((denied as Error).message)).toContain('拒绝了授权')
    const forged = new URL(REDIRECT)
    forged.search = new URLSearchParams({ error: 'access_denied', state: 'someone-else' }).toString()
    const wrongState = await rejection(flow.finish(forged, begun.attempt))
    expect(wrongState).toBeInstanceOf(OAuthFlowError)
    expect(String((wrongState as Error).message)).not.toContain('拒绝了授权')
    expect(auth.tokenRequests()).toEqual([])
  })

  it('授予的 scope 里没有 chatgpt.tokens.use.direct → OAuthFlowError(登录成功但没勾选订阅额度)', async () => {
    auth.grantedScope = 'email offline_access openid profile resource.invoke'
    const begun = await flow.begin({ redirectUri: REDIRECT, previous: null })
    const failure = await rejection(flow.finish(auth.authorize(begun.url, { clientId: 'oaiapp_x' }), begun.attempt))
    expect(failure).toBeInstanceOf(OAuthFlowError)
    expect((failure as Error).message).toBe('登录成功但没有勾选允许使用 ChatGPT 订阅额度,重新登录时勾上')
  })

  it.each([
    ['签名不是 OpenAI 的钥匙', { signedBy: 'stranger' as const }, 'signature verification failed'],
    ['nonce 不是这次登录的', { nonce: 'other-nonce' }, '"nonce" claim'],
    ['audience 不是签发的 client id', { aud: 'oaiapp_other' }, '"aud" (audience)'],
  ])('ID 令牌%s → 拒(OAuthFlowError)', async (_label, twist, reason) => {
    auth.idTokenTwist = twist
    const begun = await flow.begin({ redirectUri: REDIRECT, previous: null })
    const failure = await rejection(flow.finish(auth.authorize(begun.url, { clientId: 'oaiapp_x' }), begun.attempt))
    expect(failure).toBeInstanceOf(OAuthFlowError)
    expect((failure as Error).message).toContain('没通过校验')
    expect((failure as Error).message).toContain(reason)
  })

  it('刷新:form 发 refresh_token + 签发的 client id + resource、不带 scope;成功两把令牌都换新的,答里没有 ID 令牌就留着旧的', async () => {
    clock.advance(1_000)
    const next = await flow.refresh(credential())
    expect(next).toEqual({ accessToken: 'at-1', refreshToken: 'rt-1', idToken: 'id-old', expiresAt: 51_000 + 3_600_000, scopes: FULL_SCOPE.split(' ') })
    expect(auth.tokenRequests().map((request) => request.form)).toEqual([{ grant_type: 'refresh_token', refresh_token: 'rt-old', resource: 'https://api.openai.com/v1', client_id: 'oaiapp_x' }])
    auth.refreshIdToken = true
    const withIdToken = await flow.refresh(credential({ refreshToken: 'rt-1' }))
    expect([withIdToken.accessToken, withIdToken.refreshToken, withIdToken.idToken === 'id-old']).toEqual(['at-2', 'rt-2', false])
  })

  it('刷新失败:七种死错误码 → dead(含 error 套在对象里的写法);503、连不上、别的 4xx → transient', async () => {
    const kinds: string[] = []
    const failOnce = async (reply: FakeOpenAIAuth['replies'][number]): Promise<void> => {
      auth.replies.push(reply)
      const failure = await rejection(flow.refresh(credential()))
      expect(failure).toBeInstanceOf(OAuthRefreshError)
      kinds.push((failure as OAuthRefreshError).kind)
    }
    expect(CHATGPT_DEAD_REFRESH_ERRORS.size).toBe(7)
    for (const code of CHATGPT_DEAD_REFRESH_ERRORS) await failOnce({ status: 400, body: { error: code } })
    await failOnce({ status: 401, body: { error: { code: 'refresh_token_reused', message: 'reused' } } })
    await failOnce({ status: 503, body: { error: 'temporarily_unavailable' } })
    await failOnce('network')
    await failOnce({ status: 400, body: { error: 'invalid_request' } })
    expect(kinds).toEqual(['dead', 'dead', 'dead', 'dead', 'dead', 'dead', 'dead', 'dead', 'transient', 'transient', 'transient'])
  })

  it('撤销:POST revocation_endpoint,token=刷新令牌、token_type_hint=refresh_token、签发的 client id', async () => {
    await flow.revoke(credential({ refreshToken: 'rt-live' }))
    const revokes = auth.requests.filter((request) => request.url === FAKE_REVOKE)
    expect(revokes.map((request) => [request.method, request.form])).toEqual([['POST', { token: 'rt-live', token_type_hint: 'refresh_token', client_id: 'oaiapp_x' }]])
    expect(auth.requests.some((request) => request.url === FAKE_TOKEN)).toBe(false)
  })
})
