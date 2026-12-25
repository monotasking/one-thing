import { z } from 'zod'
import { defineExtension } from '@onething/backend-next/extension'
import { KimiProvider } from './kimi-provider.js'

export const KIMI_API_KEY_ENV = ['MOONSHOT_API_KEY', 'KIMI_API_KEY'] as const

export const kimiSettingsSchema = z.object({
  endpoint: z.enum(['cn', 'global', 'coding']).default('cn').describe('Kimi 的钥匙是在哪开的:国内版开放平台、海外版开放平台,还是 Kimi Code 编程套餐;选错了会连不上,或者在套餐之外再按用量扣一次钱。').meta({ title: '钥匙是在哪开的', options: { cn: '国内版开放平台', global: '海外版开放平台', coding: 'Kimi Code 编程套餐' } }),
})

type KimiSettings = z.infer<typeof kimiSettingsSchema>

export const kimiExtension = defineExtension({
  manifest: {
    id: 'kimi',
    name: 'Kimi',
    provider: true,
    version: '0.0.0',
    description: 'Kimi(Moonshot)服务商:OpenAI Chat 协议,思考块走 reasoning_content。设置 kimi.endpoint(按空间分,每个空间各一份;每个空间各登记一份服务商实例,钥匙取那个空间的凭证池)三档:cn = 国内版开放平台 https://api.moonshot.cn/v1(缺省)、global = 海外版开放平台 https://api.moonshot.ai/v1、coding = Kimi Code 编程套餐 https://api.kimi.com/coding/v1(套餐的钥匙只在这个地址能用,没有国内 / 海外之分;通用钥匙留在通用地址上会在套餐之外再按量计费);改了档位就注销旧实例、用新地址重建、重新登记。模型表随档位换:开放平台 kimi-k3、kimi-k2.6、kimi-k2.7-code、kimi-k2.7-code-highspeed,编程套餐 k3、k3-256k、kimi-for-coding、kimi-for-coding-highspeed(套餐按月费,单价记 0)。思考(依据 Kimi 开放平台「思考模型」文档 platform.kimi.com/docs/guide/use-kimi-k2-thinking-model,2026-10-18 查):缺省档位什么都不发;kimi-k2.6 能开关,明确选了档位发 thinking { type: enabled | disabled }(选 off 发 disabled,别的档都是 enabled);kimi-k3 一代(资料表 kimi-k3,现拉回来的 kimi-k3.1-pro 这类)总在思考、不收 thinking 参数,用顶层 reasoning_effort 调强度,low / high / max 三档原样发(服务端缺省 max,就是缺省档);发不发 reasoning_effort 看模型声明里有没有带强度的档;kimi-k2.7-code 一族与编程套餐的型号总在思考、不收开关,levels 只有一档 on,永远不发思考字段。带回思考(同一页):一次工具调用循环里的 reasoning_content 都要随请求带回;kimi-k3 与 kimi-k2.7-code 一族的保留式思考始终开着,历史轮次的也必须原样带回,所以这几只每一轮的助手思考都带,编程套餐的 k3、k3-256k 是同一代 K3,按同样算(文档没点套餐的名字,是推断);kimi-k2.6 的保留式思考缺省关(thinking.keep 不传),kimi-for-coding 一族文档没提,这几只只带最后一条用户消息之后的助手思考。temperature 一律不发(文档:不可修改,请勿显式传入)。现拉回来、资料表里没有的型号:list-models 带 supports_reasoning 的照它说(false 不思考,true 按规则认、对不上当常开一档),没带的按 KIMI_THINKING_RULES 认(kimi-k3 起分低中高、kimi-k2.x-code 与 thinking 型号与 kimi-for-coding、k3 常开一档、kimi-k2.6 起开关两档)。缓存命中按 usage 顶层的 cached_tokens 记,没有再读 prompt_tokens_details.cached_tokens。钥匙先取凭证池里 kimi 第一条没停用的(credentials add providerId=kimi),池子里没有再读环境变量 MOONSHOT_API_KEY / KIMI_API_KEY(按这个次序取第一个有值的)(只在缺省空间)(老后端读的是 MOONSHOT_API_KEY / KIMI_API_KEY);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。上下文、输出上限、是否收图与美元单价取自 models.dev 目录(moonshotai-cn / moonshotai / kimi-code-plan-cn,2026-10-16 抓取,老后端的模型目录就是它)。模型列表(10-25 起):上面那张表是那一档的资料表;有钥匙时核心从 GET <服务地址>/models 现拉,与资料表合并,按 KIMI_NOT_FOR_CHAT 滤掉;服务地址可经 models.setProviderBaseUrl 按空间换,填了就盖过档位算出的地址。',
    settings: { version: 1, scope: 'space', schema: kimiSettingsSchema },
  },
  async activate(api) {
    await api.spaces.each(async (space) => {
      const register = (): Promise<() => void> => space.providers.registerWithApiKey({ providerId: 'kimi', envVar: KIMI_API_KEY_ENV, create: (apiKey, address) => new KimiProvider(apiKey, space.settings.get<KimiSettings>().endpoint, undefined, address.baseUrl) })
      const registration = { off: await register(), stopped: false, switching: Promise.resolve() }
      space.onDispose(() => { registration.stopped = true })
      space.settings.onChange((_value, keys) => {
        if (!keys.includes('endpoint')) return
        registration.switching = registration.switching.then(async () => {
          if (registration.stopped) return
          registration.off()
          registration.off = await register()
          if (registration.stopped) registration.off()
        }).catch((err: unknown) => { api.log.warn('kimi endpoint switch failed', { spaceId: space.spaceId, err }) })
      })
    })
  },
})
