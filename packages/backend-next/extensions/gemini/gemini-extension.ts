import { defineExtension } from '@onething/backend-next/extension'
import { GeminiVendor } from './gemini-provider.js'

export const GEMINI_API_KEY_ENV = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'] as const

export const geminiExtension = defineExtension({
  manifest: {
    id: 'gemini',
    name: 'Gemini',
    provider: true,
    version: '0.0.0',
    description: 'Google 的 Gemini 服务商:官方 generateContent 流式协议(@google/genai,Gemini Developer API,不走 Vertex),五个模型(3.1-pro-preview、3-flash-preview、2.5-pro、2.5-flash、2.5-flash-lite),上下文与输出上限抄官方模型页,单价抄 2026-10-16 版官方价格页(提示 20 万 token 以下的标准档,输出价含思考 token,所以用量里输出 = 回答 + 思考)。思考档位(官方 thinking 页,2026-10-26 查):协议的标准写法发 thinkingLevel(档名大写,MINIMAL 到 XHIGH),2.5 一代不认 thinkingLevel、由这一家改发 thinkingBudget(官方 OpenAI 兼容页的换算:低 1024、中 8192、高 24576,关 = 0;2.5-pro 关不掉,档位表里没有关),选了档时带 includeThoughts;没选档时缺省会想的只发 thinkingConfig { includeThoughts: true }(不带就拿不回想的内容)、不定档,缺省不想的(2.5-flash-lite)什么都不发。思考签名记在推理块标注的 thoughtSignature 一格(不占 Anthropic 的 signature),下一次请求挂回推理之后的那个 part。每个空间各登记一份实例,钥匙先取那个空间的凭证池里 gemini 第一条没停用的(credentials add providerId=gemini),池子里没有再读环境变量 GEMINI_API_KEY / GOOGLE_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY(按这个次序取第一个有值的)(只在缺省空间);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。模型列表(10-25 起):上面那张表是资料表;有钥匙时核心从 GET <服务地址>/v1beta/models 现拉,只列支持 generateContent 的,inputTokenLimit / outputTokenLimit 当上下文与输出上限,每型的 thinking 是厂商说的会不会想(true 按 GEMINI_THINKING_RULES 认档:2.5-flash-lite 能关缺省不想、2.5-flash 能关缺省中、2.5-pro 关不掉缺省中、3-pro 只有 low / high、3 到 3.6 的 flash 从 minimal 到 high、4 的 neon 与 hydrogen 到 xhigh、4 的其余缺省 medium、3 起别的 low 到 high,都常开;规则对不上的当低中高常开;false 不思考;没说的也按规则),按 GEMINI_NOT_FOR_CHAT 滤掉嵌入、生图、语音、实时这类;服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'gemini', envVar: GEMINI_API_KEY_ENV, create: (apiKey, address) => new GeminiVendor(apiKey, undefined, address.baseUrl) })
  },
})
