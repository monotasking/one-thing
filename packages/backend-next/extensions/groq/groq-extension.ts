import { defineExtension } from '@onething/backend-next/extension'
import { GroqProvider } from './groq-provider.js'

export const GROQ_API_KEY_ENV = 'GROQ_API_KEY'

export const groqExtension = defineExtension({
  manifest: {
    id: 'groq',
    name: 'Groq',
    provider: true,
    version: '0.0.0',
    description: 'Groq 服务商(做推理芯片的那家,不是 xAI 的 Grok):OpenAI Chat 协议(https://api.groq.com/openai/v1)。思考走 reasoning_effort,增量在 delta.reasoning;gpt-oss 是 low / medium / high,Qwen 3.8 多一档 none 且不选就不出思考。历史思考不带回。依据 console.groq.com 的 Reasoning 页。钥匙先取那个空间的凭证池里 groq 第一条没停用的(credentials add providerId=groq),池子里没有再读环境变量 GROQ_API_KEY(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(groq);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'groq', envVar: GROQ_API_KEY_ENV, create: (apiKey, address) => new GroqProvider(apiKey, undefined, address.baseUrl) })
  },
})
