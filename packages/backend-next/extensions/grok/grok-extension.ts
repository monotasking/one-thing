import { defineExtension } from '@onething/backend-next/extension'
import { GrokVendor } from './grok-provider.js'

export const GROK_API_KEY_ENV = 'ONETHING_NEXT_GROK_KEY'

export const grokExtension = defineExtension({
  manifest: {
    id: 'grok',
    name: 'Grok',
    provider: true,
    version: '0.0.0',
    description: 'xAI 的 Grok 服务商:OpenAI Chat 协议(https://api.x.ai/v1/chat/completions;官方把这条标为 legacy、新功能先上 Responses),七个模型(grok-4.7、grok-4.6、grok-4.5、grok-4.3、grok-4.20-0309-reasoning、grok-4.20-0309-non-reasoning、grok-build-0.1),读得了图片、读不了 PDF(Chat 这条线只收 image_url)。思考走顶层 reasoning_effort:4.5 起 low / medium / high / xhigh 原样发、关不掉,选关按最低的 low 发;4.3 多一档关,发 none;grok-4.20 两只与 grok-build 没有档位,什么都不发;没选档位时什么都不发、由服务端按模型缺省(4.5 起缺省 high)。现拉回来、资料表里没有的型号按 GROK_THINKING_RULES 认档(带 reasoning 字样的没有档,4.5 起与 5 起 low 到 xhigh 关不掉,4.3 多一档关、缺省 low,3-mini 低高两档)。用量照 OpenAI 的字段读(缓存命中 prompt_tokens_details.cached_tokens、推理 completion_tokens_details.reasoning_tokens),xAI 自报的 cost_in_usd_ticks 不用。单价与上下文抄 2026-10-18 的 docs.x.ai 模型价格表(20 万 token 以下那一档),输出上限抄同日的 models.dev。每个空间各登记一份实例,钥匙先取那个空间的凭证池里 grok 第一条没停用的(credentials add providerId=grok),池子里没有再读环境变量 ONETHING_NEXT_GROK_KEY(只在缺省空间);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。模型列表(10-25 起):上面那张表是资料表;有钥匙时核心从 GET <服务地址>/models 现拉,按 GROK_NOT_FOR_CHAT 滤掉生图、视频、嵌入;服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'grok', envVar: GROK_API_KEY_ENV, create: (apiKey, address) => new GrokVendor(apiKey, undefined, address.baseUrl) })
  },
})
