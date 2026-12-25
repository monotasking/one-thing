import { defineExtension } from '@onething/backend-next/extension'
import { MistralProvider } from './mistral-provider.js'

export const MISTRAL_API_KEY_ENV = 'MISTRAL_API_KEY'

export const mistralExtension = defineExtension({
  manifest: {
    id: 'mistral',
    name: 'Mistral AI',
    provider: true,
    version: '0.0.0',
    description: 'Mistral 服务商:OpenAI Chat 形状的协议(https://api.mistral.ai/v1),有五处不同:思考夹在 content 数组的 thinking 块里(流式与带回都是),不走 reasoning_content;请求不认 stream_options,用量总在最后一帧;工具调用 id 只收 9 位字母数字,别家留下的 id 按哈希换成 9 位;PDF 走 document_url;工具结果后面不能直接跟用户消息,中间补一句助手的 Done.。思考走 reasoning_effort:Large 4 是 low / medium / high,Mistral 5 是 low / high / max,Small 与 Medium 是 none / high(缺省 none)。每一轮的思考都带回。依据 docs.mistral.ai 的 Reasoning 页与 openapi.yaml。钥匙先取那个空间的凭证池里 mistral 第一条没停用的(credentials add providerId=mistral),池子里没有再读环境变量 MISTRAL_API_KEY(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(mistral);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'mistral', envVar: MISTRAL_API_KEY_ENV, create: (apiKey, address) => new MistralProvider(apiKey, undefined, address.baseUrl) })
  },
})
