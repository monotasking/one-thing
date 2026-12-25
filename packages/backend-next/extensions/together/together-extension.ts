import { defineExtension } from '@onething/backend-next/extension'
import { TogetherProvider } from './together-provider.js'

export const TOGETHER_API_KEY_ENV = 'TOGETHER_API_KEY'

export const togetherExtension = defineExtension({
  manifest: {
    id: 'together',
    name: 'Together AI',
    provider: true,
    version: '0.0.0',
    description: 'Together AI 服务商:OpenAI Chat 协议(https://api.together.ai/v1),一把钥匙用多家开源模型。思考强度走 reasoning_effort,开关走 reasoning { enabled };增量有的模型在 reasoning_content、有的在 reasoning,两个都读。最后一条用户消息之后的思考带回。/models 回的是裸数组不是 { data },自己读。依据 docs.together.ai 的 Reasoning 页。钥匙先取那个空间的凭证池里 together 第一条没停用的(credentials add providerId=together),池子里没有再读环境变量 TOGETHER_API_KEY(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(togetherai);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'together', envVar: TOGETHER_API_KEY_ENV, create: (apiKey, address) => new TogetherProvider(apiKey, undefined, address.baseUrl) })
  },
})
