import { createServer, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { OAuthFlowError, OAuthRefreshError } from '@onething/backend-next/extension'
import { FakeOAuthFlow } from '../fake-oauth-flow.js'

interface Answer {
  readonly status: number
  readonly body: unknown
}

let server: Server
let issuer: string
let answers: Answer[]
let seen: Array<{ readonly path: string; readonly form: Record<string, string> }>

beforeEach(async () => {
  answers = []
  seen = []
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => { body += chunk.toString('utf8') })
    req.on('end', () => {
      seen.push({ path: req.url ?? '', form: Object.fromEntries(new URLSearchParams(body)) })
      const answer = answers.shift() ?? { status: 200, body: {} }
      res.writeHead(answer.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(answer.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  issuer = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
})

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve))
})

const credentialWith = (refreshToken?: string) => ({
  account: { subject: 'user-1' },
  registration: { issuer },
  token: { accessToken: 'at-1', ...(refreshToken === undefined ? {} : { refreshToken }), expiresAt: 0, scopes: [] },
})

describe('假 OAuth 流程(只给冒烟用)', () => {
  it('begin 拼 <issuer>/authorize?redirect_uri&state,重新登录带 login_hint;finish 校验 state、form POST /token 换令牌,答账号、登记与到期时刻', async () => {
    const clock = createManualClock(5_000)
    const flow = new FakeOAuthFlow(issuer, clock)
    const begun = await flow.begin({ redirectUri: 'http://127.0.0.1:9/callback', previous: null })
    const url = new URL(begun.url)
    expect(`${url.origin}${url.pathname}`).toBe(`${issuer}/authorize`)
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:9/callback')
    expect(url.searchParams.get('state')).toBe(begun.attempt.state)
    expect(url.searchParams.has('login_hint')).toBe(false)
    const again = await flow.begin({ redirectUri: 'http://127.0.0.1:9/callback', previous: { account: { subject: 'user-1', email: 'u@example.test' }, registration: {}, idToken: null } })
    expect(new URL(again.url).searchParams.get('login_hint')).toBe('u@example.test')
    answers.push({ status: 200, body: { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 60, sub: 'user-1', email: 'u@example.test' } })
    const grant = await flow.finish(new URL(`http://127.0.0.1:9/callback?code=c-1&state=${begun.attempt.state}`), begun.attempt)
    expect(grant).toEqual({ account: { subject: 'user-1', email: 'u@example.test' }, registration: { issuer }, token: { accessToken: 'at-1', refreshToken: 'rt-1', expiresAt: 65_000, scopes: [] } })
    expect(seen).toEqual([{ path: '/token', form: { grant_type: 'authorization_code', code: 'c-1', redirect_uri: 'http://127.0.0.1:9/callback' } }])
  })

  it('finish 的失败都是 OAuthFlowError:state 对不上、回调带 error、没有授权码、/token 答非 2xx、没答 sub', async () => {
    const flow = new FakeOAuthFlow(issuer, createManualClock(0))
    const { attempt } = await flow.begin({ redirectUri: 'http://127.0.0.1:9/callback', previous: null })
    const callback = (query: string) => new URL(`http://127.0.0.1:9/callback?${query}`)
    await expect(flow.finish(callback(`code=c&state=forged`), attempt)).rejects.toThrow(OAuthFlowError)
    await expect(flow.finish(callback(`error=access_denied&state=${attempt.state}`), attempt)).rejects.toThrow('access_denied')
    await expect(flow.finish(callback(`state=${attempt.state}`), attempt)).rejects.toThrow('没有授权码')
    answers.push({ status: 400, body: { error: 'invalid_grant' } })
    await expect(flow.finish(callback(`code=c&state=${attempt.state}`), attempt)).rejects.toThrow('400 invalid_grant')
    answers.push({ status: 200, body: { access_token: 'at-1' } })
    await expect(flow.finish(callback(`code=c&state=${attempt.state}`), attempt)).rejects.toThrow(OAuthFlowError)
    expect(seen).toHaveLength(2)
  })

  it('refresh:POST /token grant_type=refresh_token,没给新刷新令牌就留旧的;4xx(invalid_grant)抛 dead;5xx 与连不上抛 transient;没有刷新令牌抛 dead', async () => {
    const flow = new FakeOAuthFlow(issuer, createManualClock(1_000))
    answers.push({ status: 200, body: { access_token: 'at-2', expires_in: 30 } })
    expect(await flow.refresh(credentialWith('rt-1'))).toEqual({ accessToken: 'at-2', refreshToken: 'rt-1', expiresAt: 31_000, scopes: [] })
    expect(seen.at(-1)).toEqual({ path: '/token', form: { grant_type: 'refresh_token', refresh_token: 'rt-1' } })
    answers.push({ status: 400, body: { error: 'invalid_grant' } })
    await expect(flow.refresh(credentialWith('rt-1'))).rejects.toMatchObject({ name: 'OAuthRefreshError', kind: 'dead' })
    answers.push({ status: 503, body: {} })
    await expect(flow.refresh(credentialWith('rt-1'))).rejects.toMatchObject({ kind: 'transient' })
    await expect(flow.refresh(credentialWith())).rejects.toMatchObject({ kind: 'dead' })
    await new Promise((resolve) => server.close(resolve))
    const refused = await flow.refresh(credentialWith('rt-1')).then(() => null, (err: unknown) => err)
    expect(refused).toBeInstanceOf(OAuthRefreshError)
    expect(refused).toMatchObject({ kind: 'transient' })
  })

  it('revoke:POST /revoke 带刷新令牌(没有就带访问令牌);非 2xx 抛错', async () => {
    const flow = new FakeOAuthFlow(issuer, createManualClock(0))
    await flow.revoke(credentialWith('rt-9'))
    await flow.revoke(credentialWith())
    expect(seen).toEqual([
      { path: '/revoke', form: { token: 'rt-9', token_type_hint: 'refresh_token' } },
      { path: '/revoke', form: { token: 'at-1', token_type_hint: 'access_token' } },
    ])
    answers.push({ status: 500, body: {} })
    await expect(flow.revoke(credentialWith('rt-9'))).rejects.toThrow('撤销没成')
  })
})
