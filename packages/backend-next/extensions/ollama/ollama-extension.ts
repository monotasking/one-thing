import { defineExtension } from '@onething/backend-next/extension'
import { OllamaProvider } from './ollama-provider.js'

export const OLLAMA_API_KEY_ENV = 'OLLAMA_API_KEY'

export const ollamaExtension = defineExtension({
  manifest: {
    id: 'ollama',
    name: 'Ollama',
    provider: true,
    version: '0.0.0',
    description: 'Ollama 服务商,登记两家:ollama = 本机 http://127.0.0.1:11434,不要钥匙,模型就是本机装好的那些;ollama-cloud = Ollama 云端 https://ollama.com,要钥匙。走 Ollama 自己的 /api/chat(官方 ollama 客户端库),不走它的 OpenAI 兼容接口:兼容接口设不了上下文长度,显存小于 24GB 的机器缺省只有 4096,会话稍长就装不下。本机每个请求带 num_ctx:模型的 Modelfile 写了就用写的,没写取模型上限与 65536 里小的(官方建议编程与搜网至少 64000),模型卡报的上下文与它一致;云端不带,服务端用模型上限。思考走 think:开关发 true / false,有档名的原样发,有哪几档读 /api/show 的 thinking.values。最后一条用户消息之后的思考带回。图片带 base64,PDF 不收。嵌入模型不列。依据 docs.ollama.com。云端钥匙先取那个空间的凭证池里 ollama-cloud 第一条没停用的(credentials add providerId=ollama-cloud),池子里没有再读环境变量 OLLAMA_API_KEY(只在缺省空间)。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'ollama', name: 'Ollama', create: (_apiKey, address) => new OllamaProvider('local', '', undefined, address.baseUrl) })
    await api.providers.registerWithApiKey({ providerId: 'ollama-cloud', name: 'Ollama Cloud', envVar: OLLAMA_API_KEY_ENV, create: (apiKey, address) => new OllamaProvider('cloud', apiKey, undefined, address.baseUrl) })
  },
})
