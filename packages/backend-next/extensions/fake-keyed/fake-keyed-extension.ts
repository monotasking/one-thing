import { defineExtension } from '@onething/backend-next/extension'
import { FAKE_KEYED_PROVIDER_ID, FakeKeyedProvider } from './fake-keyed-provider.js'

export const fakeKeyedExtension = defineExtension({
  manifest: {
    id: 'fake-keyed',
    name: '假钥匙服务商',
    provider: true,
    version: '0.0.0',
    description: '只给测试与门用的服务商,不连任何网络:服务商 fake-keyed 用 API 钥匙(钥匙池里的,或没有时什么都不用),OpenAI Chat 协议,一只模型 fake-keyed-1(单价 0、不思考、只收文本),请求在进程里由一只假 fetch 按这次请求带的钥匙作答。钥匙里含 -quota- 答 429 insufficient_quota(额度用完),-invalid- 答 401 invalid_api_key,-forbidden- 答 403,-limited- 答 429 rate_limit_exceeded(限流),-down- 答 503(服务商出错);含 -midway- 先吐四个字、再在流里报 insufficient_quota;别的钥匙流式答一句「钥匙 <末四位> 答:<最后一句用户消息>」,看答的是哪把钥匙就知道这一次用的是谁。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: FAKE_KEYED_PROVIDER_ID, create: (apiKey) => new FakeKeyedProvider(apiKey) })
  },
})
