import { z } from 'zod'
import { defineExtension } from '@onething/backend-next/extension'
import { ZhipuProvider } from './zhipu-provider.js'

export const ZHIPU_API_KEY_ENV = ['ZHIPU_API_KEY', 'ZHIPUAI_API_KEY', 'ZAI_API_KEY'] as const

export const zhipuSettingsSchema = z.object({
  endpoint: z.enum(['general', 'coding']).default('general').describe('智谱的钥匙是按量付费的,还是 GLM Coding Plan 编程套餐的;两种钥匙互不通用,选错了会连不上。').meta({ title: '钥匙是在哪开的', options: { general: '按量付费', coding: 'GLM Coding Plan 编程套餐' } }),
})

type ZhipuSettings = z.infer<typeof zhipuSettingsSchema>

export const zhipuExtension = defineExtension({
  manifest: {
    id: 'zhipu',
    name: '智谱 GLM',
    provider: true,
    version: '0.0.0',
    description: '智谱 GLM(open.bigmodel.cn)服务商:OpenAI Chat 兼容协议,思考块走 reasoning_content。设置 zhipu.endpoint(按空间分,每个空间各一份;每个空间各登记一份服务商实例,钥匙取那个空间的凭证池)两档:general = 按量 https://open.bigmodel.cn/api/paas/v4(缺省)、coding = GLM Coding Plan 编程套餐 https://open.bigmodel.cn/api/coding/paas/v4(套餐钥匙只在套餐地址能用);改了档位就注销旧实例、用新地址重建、重新登记。模型表随档位换:按量 glm-5.3、glm-5.3-flash、glm-5.2、glm-5.1、glm-5、glm-4.7、glm-4.7-flash(免费)、glm-4.6,编程套餐 glm-5.3、glm-5.3-highspeed、glm-5.3-flash(套餐按月费,单价记 0);一律只收文字(老后端没给这家声明收图)。思考(依据智谱「思考模式」文档 docs.bigmodel.cn/cn/guide/capabilities/thinking-mode,2026-10-18 查):glm-5.3 与 glm-5.3-flash 强制思考、不能关,glm-5.3-highspeed 按同一只模型算;reasoning_effort(「对话补全」参考,2026-10-26 查:只在 GLM-5.2 起支持,缺省 max;5.3 一族只认 low / high / max,5.2 的 low / medium 映射成 high、xhigh 映射成 max,none 等于不想)让 5.3 一族有 low / high / max 三档(发 thinking enabled 加同名的 reasoning_effort,缺省 max,选关夹到 low),glm-5.2 有关 / high / max 三档(关发 disabled,缺省 max);其余 GLM-4.5 以后的型号只有开 / 关两档(off 与 on,缺省开着),明确选了档位才发 thinking { type: enabled | disabled };缺省档位什么都不发。现拉回来、资料表里没有的型号按 ZHIPU_THINKING_RULES 认档(glm-5.3 起与 glm-6 起分 low / high / max、glm-5.2 分关 / high / max、glm-z1 常开一档、glm-4.5 起与 glm-5 开关两档;glm-4 一代不思考)。带回思考(同一页):交错式思考 + 工具时必须保留 reasoning_content 并随工具结果一并返回,所以按量档每个型号都带最后一条用户消息之后的助手思考;保留式思考在 Coding Plan 端点缺省开着、标准端点缺省关着(要在标准端点开得另发 clear_thinking: false,这里不发),所以编程套餐档每一轮的助手思考都带。用量照 OpenAI Chat 的字段读,缓存命中在 prompt_tokens_details.cached_tokens。钥匙先取凭证池里 zhipu 第一条没停用的(credentials add providerId=zhipu),池子里没有再读环境变量 ZHIPU_API_KEY / ZHIPUAI_API_KEY / ZAI_API_KEY(按这个次序取第一个有值的)(只在缺省空间)(老后端读的是 ZAI_API_KEY / ZHIPU_API_KEY / ZHIPUAI_API_KEY);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。上下文、输出上限与美元单价取自 models.dev 目录(zhipuai / zhipuai-coding-plan,2026-10-16 抓取,老后端的模型目录就是它)。模型列表(10-25 起):上面那张表是那一档的资料表;有钥匙时核心从 GET <服务地址>/models 现拉,与资料表合并,按 ZHIPU_NOT_FOR_CHAT 滤掉嵌入、生图、视频、语音这类;服务地址可经 models.setProviderBaseUrl 按空间换,填了就盖过档位算出的地址。',
    settings: { version: 1, scope: 'space', schema: zhipuSettingsSchema },
  },
  async activate(api) {
    await api.spaces.each(async (space) => {
      const register = (): Promise<() => void> => space.providers.registerWithApiKey({ providerId: 'zhipu', envVar: ZHIPU_API_KEY_ENV, create: (apiKey, address) => new ZhipuProvider(apiKey, space.settings.get<ZhipuSettings>().endpoint, undefined, address.baseUrl) })
      const registration = { off: await register(), stopped: false, switching: Promise.resolve() }
      space.onDispose(() => { registration.stopped = true })
      space.settings.onChange((_value, keys) => {
        if (!keys.includes('endpoint')) return
        registration.switching = registration.switching.then(async () => {
          if (registration.stopped) return
          registration.off()
          registration.off = await register()
          if (registration.stopped) registration.off()
        }).catch((err: unknown) => { api.log.warn('zhipu endpoint switch failed', { spaceId: space.spaceId, err }) })
      })
    })
  },
})
