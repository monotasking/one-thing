import { defineExtension } from '@onething/backend-next/extension'
import { FakeOAuthFlow } from './fake-oauth-flow.js'
import { FAKE_OAUTH_PROVIDER_ID, FakeOAuthProvider } from './fake-oauth-provider.js'

export const FAKE_OAUTH_ISSUER_ENV = 'ONETHING_NEXT_FAKE_OAUTH_ISSUER'
const LOCAL_ISSUER = /^http:\/\/127\.0\.0\.1:\d{1,5}$/

export const fakeOAuthExtension = defineExtension({
  manifest: {
    id: 'fake-oauth',
    name: '假 OAuth 服务商',
    provider: true,
    version: '0.0.0',
    description: '只给冒烟与测试用的 OAuth 登录服务商,不连任何真服务商:环境变量 ONETHING_NEXT_FAKE_OAUTH_ISSUER 设成 http://127.0.0.1:<端口> 时才登记,没设什么都不做(设了但不是本机回环地址的记一行 warn、也不登记)。登录流程:授权地址 <issuer>/authorize?redirect_uri&state(重新登录时带 login_hint),回调路径 /callback,校验 state 后 form POST <issuer>/token 换 { access_token, refresh_token, expires_in, sub, email };刷新 POST 同一处 grant_type=refresh_token(答 4xx 如 400 invalid_grant 算刷新令牌失效、连不上或 5xx 算暂时失败);登出时 POST <issuer>/revoke 撤销刷新令牌。服务商 fake-oauth 是 OpenAI Chat 协议,baseUrl <issuer>/v1,一只模型 fake-oauth-m1(单价 0、不思考、只收文本),钥匙是每次请求现取的登录令牌。',
  },
  activate(api) {
    const issuer = process.env[FAKE_OAUTH_ISSUER_ENV]
    if (issuer === undefined || issuer.length === 0) return
    if (!LOCAL_ISSUER.test(issuer)) {
      api.log.warn('fake oauth issuer is not loopback, skipped', { env: FAKE_OAUTH_ISSUER_ENV })
      return
    }
    api.providers.registerWithOAuth({ providerId: FAKE_OAUTH_PROVIDER_ID, flow: new FakeOAuthFlow(issuer, api.clock), create: (access) => new FakeOAuthProvider(issuer, access) })
  },
})
