import { defineExtension } from '@onething/backend-next/extension'
import { NvidiaProvider } from './nvidia-provider.js'

export const NVIDIA_API_KEY_ENV = 'NVIDIA_API_KEY'

export const nvidiaExtension = defineExtension({
  manifest: {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    provider: true,
    version: '0.0.0',
    description: 'NVIDIA NIM 服务商:OpenAI Chat 协议(https://integrate.api.nvidia.com/v1),免费额度试用、限速。思考:有强度的模型发 reasoning_effort(关 none),只有开关的发 chat_template_kwargs { enable_thinking }。增量 reasoning_content 与 reasoning 都读,最后一条用户消息之后的思考带回。依据 docs.api.nvidia.com。资料表抄 2026-12-24 的 models.dev(nvidia),单价 0。钥匙先取那个空间的凭证池里 nvidia 第一条没停用的(credentials add providerId=nvidia),池子里没有再读环境变量 NVIDIA_API_KEY(只在缺省空间)。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'nvidia', envVar: NVIDIA_API_KEY_ENV, create: (apiKey, address) => new NvidiaProvider(apiKey, undefined, address.baseUrl) })
  },
})
