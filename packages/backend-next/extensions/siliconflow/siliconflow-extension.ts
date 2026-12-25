import { z } from 'zod'
import { defineExtension } from '@onething/backend-next/extension'
import { SiliconflowProvider } from './siliconflow-provider.js'

export const SILICONFLOW_API_KEY_ENV = ['SILICONFLOW_API_KEY', 'SILICONFLOW_CN_API_KEY'] as const

export const siliconflowSettingsSchema = z.object({
  endpoint: z.enum(['cn', 'global']).default('cn').describe('中国站和国际站的钥匙互不通用。').meta({ title: '钥匙是在哪开的', options: { cn: '中国站', global: '国际站' } }),
})

type SiliconflowSettings = z.infer<typeof siliconflowSettingsSchema>

export const siliconflowExtension = defineExtension({
  manifest: {
    id: 'siliconflow',
    name: '硅基流动',
    provider: true,
    version: '0.0.0',
    description: '硅基流动服务商:OpenAI Chat 协议,一把钥匙用多家开源模型。设置 siliconflow.endpoint 两档:cn = https://api.siliconflow.cn/v1(缺省)、global = https://api.siliconflow.com/v1。思考开关走 enable_thinking,只对关得掉的模型发;强度两种写法:GLM-5、DeepSeek V4 与 Qwen3.8-27B 发 reasoning_effort,别的发 thinking_budget(低 4096、中 16384、高 32768)。最后一条用户消息之后的思考带回。依据 docs.siliconflow.cn 的「创建对话请求」。钥匙先取那个空间的凭证池里 siliconflow 第一条没停用的(credentials add providerId=siliconflow),池子里没有再读环境变量 SILICONFLOW_API_KEY / SILICONFLOW_CN_API_KEY(按这个次序取第一个有值的)(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(siliconflow-cn / siliconflow);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
    settings: { version: 1, scope: 'space', schema: siliconflowSettingsSchema },
  },
  async activate(api) {
    await api.spaces.each(async (space) => {
      const register = (): Promise<() => void> => space.providers.registerWithApiKey({ providerId: 'siliconflow', envVar: SILICONFLOW_API_KEY_ENV, create: (apiKey, address) => new SiliconflowProvider(apiKey, space.settings.get<SiliconflowSettings>().endpoint, undefined, address.baseUrl) })
      const registration = { off: await register(), stopped: false, switching: Promise.resolve() }
      space.onDispose(() => { registration.stopped = true })
      space.settings.onChange((_value, keys) => {
        if (!keys.includes('endpoint')) return
        registration.switching = registration.switching.then(async () => {
          if (registration.stopped) return
          registration.off()
          registration.off = await register()
          if (registration.stopped) registration.off()
        }).catch((err: unknown) => { api.log.warn('siliconflow endpoint switch failed', { spaceId: space.spaceId, err }) })
      })
    })
  },
})
