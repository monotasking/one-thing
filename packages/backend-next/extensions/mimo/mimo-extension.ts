import { defineExtension } from '@onething/backend-next/extension'
import { MimoProvider } from './mimo-provider.js'

export const MIMO_API_KEY_ENV = ['MIMO_API_KEY', 'XIAOMI_API_KEY'] as const

export const mimoExtension = defineExtension({
  manifest: {
    id: 'mimo',
    name: '小米 MiMo',
    provider: true,
    version: '0.0.0',
    description: '小米 MiMo 开放平台服务商:OpenAI Chat 协议(https://api.xiaomimimo.com/v1,按量钥匙;Token Plan 的钥匙要把服务地址换成套餐页给的那个)。思考只有开关,缺省开,发 thinking { type: enabled | disabled }。带工具调用的历史必须原样带回 reasoning_content,否则接口答 400,所以每一轮的思考都带。依据 mimo.mi.com 的 Deep Thinking 页。钥匙先取那个空间的凭证池里 mimo 第一条没停用的(credentials add providerId=mimo),池子里没有再读环境变量 MIMO_API_KEY / XIAOMI_API_KEY(按这个次序取第一个有值的)(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(xiaomi);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'mimo', envVar: MIMO_API_KEY_ENV, create: (apiKey, address) => new MimoProvider(apiKey, undefined, address.baseUrl) })
  },
})
