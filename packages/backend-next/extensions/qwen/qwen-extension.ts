import { z } from 'zod'
import { defineExtension } from '@onething/backend-next/extension'
import { QwenProvider } from './qwen-provider.js'

export const QWEN_API_KEY_ENV = 'ONETHING_NEXT_QWEN_KEY'

export const qwenSettingsSchema = z.object({
  endpoint: z.enum(['cn', 'intl', 'coding']).default('cn').describe('千问的钥匙是在哪开的:国内版按量付费、海外版按量付费,还是国内版 Coding Plan 订阅;订阅的钥匙只在订阅那边能用,选错了会连不上,或者在订阅之外再按用量扣一次钱。').meta({ title: '钥匙是在哪开的', options: { cn: '国内版按量付费', intl: '海外版按量付费', coding: '国内版 Coding Plan 订阅' } }),
})

type QwenSettings = z.infer<typeof qwenSettingsSchema>

export const qwenExtension = defineExtension({
  manifest: {
    id: 'qwen',
    name: '千问',
    provider: true,
    version: '0.0.0',
    description: '千问(阿里云百炼 DashScope)服务商:OpenAI Chat 兼容协议,思考块走 reasoning_content。设置 qwen.endpoint(按空间分,每个空间各一份;每个空间各登记一份服务商实例,钥匙取那个空间的凭证池)三档:cn = 国内版按量 https://dashscope.aliyuncs.com/compatible-mode/v1(缺省)、intl = 海外版按量 https://dashscope-intl.aliyuncs.com/compatible-mode/v1、coding = 国内版 Coding Plan 订阅 https://coding.dashscope.aliyuncs.com/v1(订阅钥匙 sk-sp- 只在订阅地址能用,通用钥匙留在通用地址上会在订阅之外再按量计费);改了档位就注销旧实例、用新地址重建、重新登记。模型表随档位换:按量两档 qwen3.8-max、qwen3.8-flash、qwen3.7-max、qwen3.7-plus、qwen3.7-flash、qwen3-max、qwen3-coder-plus(国内与海外单价不同),Coding Plan qwen3.7-plus、qwen3.6-plus、qwen3.5-plus、qwen3-max-2026-01-23、qwen3-coder-plus、qwen3-coder-next(订阅按月费,单价记 0)。思考只在明确选了档位时才发,缺省档位什么都不发:选 off 发 enable_thinking: false;qwen3.8 一族(百炼「深度思考」页:max、flash、27b 等都通过 reasoning_effort 调思考力度,2026-10-26 查;资料表里 qwen3.8-max 与 qwen3.8-flash,官方的 low / medium / xhigh 三档,缺省 xhigh)与 qwen4 起(low / high / xhigh,缺省 high)发 enable_thinking: true 加同名的 reasoning_effort;其余 qwen3.5 以后的混合模型与 qwen3-max 资料表里只有开 / 关两档(off 与 on),on 发 enable_thinking: true;models.dev(alibaba-cn / alibaba / alibaba-coding-plan-cn)说它们有思考预算时有低中高三档,低、中另发 thinking_budget 4096 / 16384(高不限),qwen3.8 一族只发 reasoning_effort、从不和 thinking_budget 一起发(同时收到会拒);qwen3.5 以后缺省开着,qwen3-max 缺省关着;qwen3-coder 两只不思考。现拉回来、资料表里没有的型号按 QWEN_THINKING_RULES 认档:-instruct、qwen3-coder、qwen-max / vl / coder 与 qwen2 不思考;qwen3.8 起的 xxxt 大模型分 low / medium / xhigh 常开,其余 qwen3.8 起多一档关;qwen4 起分关 / low / high / xhigh;-thinking、qwq、qvq、qwen3.x-max-preview 常开一档;qwen3.x 开关两档缺省开;qwen3-max 与 qwen-plus / flash / turbo 开关两档缺省关;其余 qwen3- 开关两档缺省开。带回思考依据百炼「Chat Completions 参数说明」的 preserve_thinking 一节(help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions,2026-10-18 查):qwen3.8-max 与 qwen3.8-flash 的 preserve_thinking 缺省开着,文档要求把历史对话里所有 reasoning_content 完整回传,qwen3.8 起的型号每一轮的助手思考都带;别的型号 preserve_thinking 缺省关着、服务端不读历史里的思考,不带;百炼「深度思考」与「Function Calling」两页没有对千问自家型号提「工具调用时必须回传」。缓存命中先读 prompt_tokens_details.cached_tokens,没有再读顶层 cached_tokens。钥匙先取凭证池里 qwen 第一条没停用的(credentials add providerId=qwen),池子里没有再读环境变量 ONETHING_NEXT_QWEN_KEY(只在缺省空间)(老后端与千问官方文档用的是 DASHSCOPE_API_KEY);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。上下文、输出上限、是否收图与美元单价取自 models.dev 目录(alibaba-cn / alibaba / alibaba-coding-plan-cn,2026-10-16 抓取,老后端的模型目录就是它;国内版单价是人民币按目录的换算记成美元)。模型列表(10-25 起):上面那张表是那一档的资料表;有钥匙时核心从 GET <服务地址>/models 现拉,与资料表合并,按 QWEN_NOT_FOR_CHAT 滤掉嵌入、重排、语音、生图这类;服务地址可经 models.setProviderBaseUrl 按空间换,填了就盖过档位算出的地址。',
    settings: { version: 1, scope: 'space', schema: qwenSettingsSchema },
  },
  async activate(api) {
    await api.spaces.each(async (space) => {
      const register = (): Promise<() => void> => space.providers.registerWithApiKey({ providerId: 'qwen', envVar: QWEN_API_KEY_ENV, create: (apiKey, address) => new QwenProvider(apiKey, space.settings.get<QwenSettings>().endpoint, undefined, address.baseUrl) })
      const registration = { off: await register(), stopped: false, switching: Promise.resolve() }
      space.onDispose(() => { registration.stopped = true })
      space.settings.onChange((_value, keys) => {
        if (!keys.includes('endpoint')) return
        registration.switching = registration.switching.then(async () => {
          if (registration.stopped) return
          registration.off()
          registration.off = await register()
          if (registration.stopped) registration.off()
        }).catch((err: unknown) => { api.log.warn('qwen endpoint switch failed', { spaceId: space.spaceId, err }) })
      })
    })
  },
})
