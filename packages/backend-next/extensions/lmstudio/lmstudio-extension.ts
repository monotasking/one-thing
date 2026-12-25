import { defineExtension } from '@onething/backend-next/extension'
import { LmstudioProvider } from './lmstudio-provider.js'

export const LMSTUDIO_API_KEY_ENV = ['LM_API_TOKEN', 'LMSTUDIO_API_KEY'] as const

export const lmstudioExtension = defineExtension({
  manifest: {
    id: 'lmstudio',
    name: 'LM Studio',
    provider: true,
    version: '0.0.0',
    description: 'LM Studio 本机服务商:OpenAI Chat 协议(http://127.0.0.1:1234/v1)。缺省不要钥匙;在 LM Studio 里打开了鉴权才要。模型从它自己的 GET /api/v1/models 现拉,只列 type 为 llm 的;上下文报已加载那一份的 context_length,没加载的报模型上限。思考开关兼容接口没写,不发,增量 reasoning_content 与 reasoning 都读。依据 lmstudio.ai/docs/developer。钥匙先取那个空间的凭证池里 lmstudio 第一条没停用的(credentials add providerId=lmstudio),池子里没有再读环境变量 LM_API_TOKEN / LMSTUDIO_API_KEY(按这个次序取第一个有值的)(只在缺省空间)。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'lmstudio', envVar: LMSTUDIO_API_KEY_ENV, create: (apiKey, address) => new LmstudioProvider(apiKey, undefined, address.baseUrl) })
  },
})
