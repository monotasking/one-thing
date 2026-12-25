import { defineExtension } from '@onething/backend-next/extension'
import { CerebrasProvider } from './cerebras-provider.js'

export const CEREBRAS_API_KEY_ENV = 'CEREBRAS_API_KEY'

export const cerebrasExtension = defineExtension({
  manifest: {
    id: 'cerebras',
    name: 'Cerebras',
    provider: true,
    version: '0.0.0',
    description: 'Cerebras 服务商:OpenAI Chat 协议(https://api.cerebras.ai/v1),出字很快。思考走 reasoning_effort(关发 none),增量在 delta.reasoning,带回历史也用 reasoning 这个字段名,每一轮都带。依据 inference-docs.cerebras.ai 的 Reasoning 页。钥匙先取那个空间的凭证池里 cerebras 第一条没停用的(credentials add providerId=cerebras),池子里没有再读环境变量 CEREBRAS_API_KEY(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(cerebras);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'cerebras', envVar: CEREBRAS_API_KEY_ENV, create: (apiKey, address) => new CerebrasProvider(apiKey, undefined, address.baseUrl) })
  },
})
