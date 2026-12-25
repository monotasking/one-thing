import { defineExtension } from '@onething/backend-next/extension'
import { VercelProvider } from './vercel-provider.js'

export const VERCEL_API_KEY_ENV = 'AI_GATEWAY_API_KEY'

export const vercelExtension = defineExtension({
  manifest: {
    id: 'vercel',
    name: 'Vercel AI Gateway',
    provider: true,
    version: '0.0.0',
    description: 'Vercel AI Gateway 服务商:OpenAI Chat 协议(https://ai-gateway.vercel.sh/v1),一把钥匙用几百个模型,型号 id 带厂商前缀。思考走 reasoning 对象:强度发 effort,关发 enabled false;增量在 delta.reasoning。请求带 providerOptions.gateway.caching auto,让网关给 Claude 这类要显式标记的模型加提示缓存。/models 里只列 type 为 language 的。依据 vercel.com/docs/ai-gateway。资料表抄 2026-12-24 的 models.dev(vercel)。钥匙先取那个空间的凭证池里 vercel 第一条没停用的(credentials add providerId=vercel),池子里没有再读环境变量 AI_GATEWAY_API_KEY(只在缺省空间)。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'vercel', envVar: VERCEL_API_KEY_ENV, create: (apiKey, address) => new VercelProvider(apiKey, undefined, address.baseUrl) })
  },
})
