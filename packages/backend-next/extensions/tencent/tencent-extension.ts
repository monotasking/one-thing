import { defineExtension } from '@onething/backend-next/extension'
import { TencentProvider } from './tencent-provider.js'

export const TENCENT_API_KEY_ENV = 'TENCENT_TOKENHUB_API_KEY'

export const tencentExtension = defineExtension({
  manifest: {
    id: 'tencent',
    name: '腾讯云 TokenHub',
    provider: true,
    version: '0.0.0',
    description: '腾讯云 TokenHub 服务商:OpenAI Chat 协议(https://tokenhub.tencentmaas.com/v1),混元与 GLM、Kimi、DeepSeek、MiniMax 等同一把钥匙。思考:有强度的发 reasoning_effort;关,混元与 Kimi 发 reasoning_effort none,其余发 thinking { type: disabled };只有开关的发 thinking { type }。强度取值来自 models.dev,腾讯文档没有逐模型写。最后一条用户消息之后的思考以 reasoning_content 带回。依据 cloud.tencent.com/document/product/1823。钥匙先取那个空间的凭证池里 tencent 第一条没停用的(credentials add providerId=tencent),池子里没有再读环境变量 TENCENT_TOKENHUB_API_KEY(只在缺省空间)。服务地址可经 models.setProviderBaseUrl 按空间换。资料表抄 2026-12-24 的 models.dev(tencent-tokenhub)。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'tencent', envVar: TENCENT_API_KEY_ENV, create: (apiKey, address) => new TencentProvider(apiKey, undefined, address.baseUrl) })
  },
})
