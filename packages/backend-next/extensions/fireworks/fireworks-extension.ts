import { defineExtension } from '@onething/backend-next/extension'
import { FireworksProvider } from './fireworks-provider.js'

export const FIREWORKS_API_KEY_ENV = 'FIREWORKS_API_KEY'

export const fireworksExtension = defineExtension({
  manifest: {
    id: 'fireworks',
    name: 'Fireworks AI',
    provider: true,
    version: '0.0.0',
    description: 'Fireworks AI 服务商:OpenAI Chat 协议(https://api.fireworks.ai/inference/v1),一把钥匙用多家开源模型。思考走 reasoning_effort(关发 none),增量在 reasoning_content;带工具调用时必须带回本轮的思考。/models 里 supports_chat 为 false 的不列。依据 docs.fireworks.ai 的 Reasoning 页。钥匙先取那个空间的凭证池里 fireworks 第一条没停用的(credentials add providerId=fireworks),池子里没有再读环境变量 FIREWORKS_API_KEY(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(fireworks-ai);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'fireworks', envVar: FIREWORKS_API_KEY_ENV, create: (apiKey, address) => new FireworksProvider(apiKey, undefined, address.baseUrl) })
  },
})
