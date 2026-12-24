import { defineExtension } from '@onething/backend-next/extension'
import { OpenRouterVendor } from './openrouter-provider.js'

export const OPENROUTER_API_KEY_ENV = 'ONETHING_NEXT_OPENROUTER_KEY'

export const openrouterExtension = defineExtension({
  manifest: {
    id: 'openrouter',
    name: 'OpenRouter',
    provider: true,
    version: '0.0.0',
    description: 'OpenRouter 网关服务商:OpenAI Chat 协议(https://openrouter.ai/api/v1/chat/completions),每个请求带两个署名头 HTTP-Referer https://onething.app 与 X-Title onething;五个模型(openai/gpt-5.5、openai/gpt-4o、anthropic/claude-opus-5.5、anthropic/claude-sonnet-5.5、x-ai/grok-4.7),都读得了图片与 PDF。思考走 OpenRouter 统一的 reasoning 对象:档名原样发 reasoning.effort(minimal 到 max,哪几档看模型),关发 reasoning.enabled false(只有上游关得掉的模型才声明「关」这一档,关不掉的选关按最低的 low 发),gpt-4o 不思考什么都不发,没选档位时什么都不发、由上游按模型缺省。用量照 OpenAI 的字段读(缓存命中 prompt_tokens_details.cached_tokens、推理 completion_tokens_details.reasoning_tokens),OpenRouter 自报的 cost 不用,花费按目录单价算。单价、上下文与输出上限抄 2026-10-18 的 openrouter.ai/api/v1/models。每个空间各登记一份实例,钥匙先取那个空间的凭证池里 openrouter 第一条没停用的(credentials add providerId=openrouter),池子里没有再读环境变量 ONETHING_NEXT_OPENROUTER_KEY(只在缺省空间);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。模型列表(10-25 起):上面那张表是资料表;有钥匙时核心从 GET <服务地址>/models 现拉,OpenRouter 自己给的上下文(context_length)、输出上限(top_provider.max_completion_tokens)、单价(pricing 每 token 美元数,换成每百万)、看图读文件(architecture.input_modalities)、会不会思考与有哪几档(模型对象的 reasoning:supported_efforts 的档名原样收、mandatory 为 false 才有关、default_enabled 为 false 时缺省关、default_effort 是缺省档;没有这一格时 supported_parameters 含 reasoning 就是低中高三档缺省中,都没有就不思考)都用它给的,只出图不出字的不列;服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'openrouter', envVar: OPENROUTER_API_KEY_ENV, create: (apiKey, address) => new OpenRouterVendor(apiKey, undefined, address.baseUrl) })
  },
})
