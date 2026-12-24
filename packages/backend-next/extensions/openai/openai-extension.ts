import { defineExtension } from '@onething/backend-next/extension'
import { OpenAIVendor } from './openai-provider.js'

export const OPENAI_API_KEY_ENV = 'ONETHING_NEXT_OPENAI_KEY'

export const openaiExtension = defineExtension({
  manifest: {
    id: 'openai',
    name: 'OpenAI',
    provider: true,
    version: '0.0.0',
    description: 'OpenAI 官方服务商:Responses 协议(POST https://api.openai.com/v1/responses,store 恒为 false,会推理的模型带 include reasoning.encrypted_content 把加密推理拿回来、下一轮原样回传),十五个模型(gpt-5.6-sol / terra / luna、gpt-5.5、gpt-5.4 与它的 mini / nano、gpt-5.2、gpt-5.1、gpt-5 与它的 mini / nano、o3、gpt-4.1、gpt-4o),都读得了图片与 PDF。思考走 reasoning.effort:档名原样发(minimal 到 max,哪几档看模型)并带 summary auto;gpt-5.1 起的模型有「关」这一档,发 effort none(官方 reasoning 指南与模型页,2026-10-26 查:gpt-5.1、5.2、5.4 缺省不想,5.5 缺省中档);gpt-5 一代与 o3 关不掉,选关按最低的 low 发;gpt-4.1 与 gpt-4o 不思考,什么都不发;没选档位时不定 effort、由服务端按模型缺省:缺省会想的只发 reasoning { summary: auto }(不要摘要就拿不回想的内容,界面上看不见在想),缺省不想的(gpt-5.1、5.2、5.4 一族)什么都不发。现拉回来、资料表里没有的型号按 OPENAI_THINKING_RULES 认档:-chat / -instant 与 gpt-4、gpt-3 一代不思考,gpt-5-pro 只有 high,gpt-5.x-pro 从 medium 到 xhigh,gpt-5 一代从 minimal 到 high,codex 与 o 系从 low 到 high(5.2 起的 codex 到 xhigh),gpt-6 起从 low 到 max,这几样都关不掉;gpt-5.1 到 high、5.2 到 5.4 到 xhigh,能关缺省不想;5.5 到 xhigh、5.6 起到 max,能关缺省 medium;对不上的不思考。单价抄 2026-10-18 的官方价格页标准档(gpt-5.5 与 gpt-5.4 记的是 27.2 万 token 以下那一档),上下文与输出上限抄同日的 models.dev。每个空间各登记一份实例,钥匙先取那个空间的凭证池里 openai 第一条没停用的(credentials add providerId=openai),池子里没有再读环境变量 ONETHING_NEXT_OPENAI_KEY(只在缺省空间);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。模型列表(10-25 起):上面那张表是资料表;有钥匙时核心从 GET <服务地址>/models(缺省 https://api.openai.com/v1/models)现拉这把钥匙真能用的模型,与资料表合并,嵌入、语音、生图、审核、实时、搜索这类按 OPENAI_NOT_FOR_CHAT 的 id 规则滤掉;服务地址可经 models.setProviderBaseUrl 按空间换成中转站。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'openai', envVar: OPENAI_API_KEY_ENV, create: (apiKey, address) => new OpenAIVendor(apiKey, undefined, address.baseUrl) })
  },
})
