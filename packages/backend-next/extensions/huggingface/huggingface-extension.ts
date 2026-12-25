import { defineExtension } from '@onething/backend-next/extension'
import { HuggingfaceProvider } from './huggingface-provider.js'

export const HUGGINGFACE_API_KEY_ENV = ['HF_TOKEN', 'HUGGINGFACE_API_KEY'] as const

export const huggingfaceExtension = defineExtension({
  manifest: {
    id: 'huggingface',
    name: 'Hugging Face',
    provider: true,
    version: '0.0.0',
    description: 'Hugging Face Inference Providers 服务商:OpenAI Chat 协议(https://router.huggingface.co/v1),一把钥匙经多家推理商用开源模型。思考走 reasoning_effort,关发 none;增量 reasoning_content 与 reasoning 都读,最后一条用户消息之后的思考带回。/models 给的上下文按推理商分,取支持工具的在线推理商里最小的。依据 huggingface.co/docs/inference-providers。资料表抄 2026-12-24 的 models.dev(huggingface)。钥匙先取那个空间的凭证池里 huggingface 第一条没停用的(credentials add providerId=huggingface),池子里没有再读环境变量 HF_TOKEN / HUGGINGFACE_API_KEY(按这个次序取第一个有值的)(只在缺省空间)。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'huggingface', envVar: HUGGINGFACE_API_KEY_ENV, create: (apiKey, address) => new HuggingfaceProvider(apiKey, undefined, address.baseUrl) })
  },
})
