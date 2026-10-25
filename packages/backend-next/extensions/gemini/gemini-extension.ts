import { defineExtension } from '@onething/backend-next/extension'
import { GeminiVendor } from './gemini-provider.js'

export const GEMINI_API_KEY_ENV = 'ONETHING_NEXT_GEMINI_KEY'

export const geminiExtension = defineExtension({
  manifest: {
    id: 'gemini',
    name: 'Gemini',
    provider: true,
    version: '0.0.0',
    description: 'Google 的 Gemini 服务商:官方 generateContent 流式协议(@google/genai,Gemini Developer API,不走 Vertex),五个模型(3.1-pro-preview、3-flash-preview、2.5-pro、2.5-flash、2.5-flash-lite),上下文与输出上限抄官方模型页,单价抄 2026-10-16 版官方价格页(提示 20 万 token 以下的标准档,输出价含思考 token,所以用量里输出 = 回答 + 思考)。思考档位:3.x 发 thinkingLevel(低 LOW、中 MEDIUM、高 HIGH),2.5 发 thinkingBudget(低 2048、中 8192、高 24576,关 = 0;2.5-pro 关不掉,档位表里没有关),只在用户明确选了档位时才发,发时带 includeThoughts。思考签名记在推理块标注的 thoughtSignature 一格(不占 Anthropic 的 signature),下一次请求挂回推理之后的那个 part。每个空间各登记一份实例,钥匙先取那个空间的凭证池里 gemini 第一条没停用的(credentials add providerId=gemini),池子里没有再读环境变量 ONETHING_NEXT_GEMINI_KEY(只在缺省空间);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。模型列表(10-25 起):上面那张表是资料表;有钥匙时核心从 GET <服务地址>/v1beta/models 现拉,只列支持 generateContent 的,inputTokenLimit / outputTokenLimit 当上下文与输出上限,按 GEMINI_NOT_FOR_CHAT 滤掉嵌入、生图、语音、实时这类;服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'gemini', envVar: GEMINI_API_KEY_ENV, create: (apiKey, address) => new GeminiVendor(apiKey, undefined, address.baseUrl) })
  },
})
