import { z } from 'zod'
import { defineExtension } from '@onething/backend-next/extension'
import { StepfunProvider } from './stepfun-provider.js'

export const STEPFUN_API_KEY_ENV = ['STEPFUN_API_KEY', 'STEP_API_KEY'] as const

export const stepfunSettingsSchema = z.object({
  endpoint: z.enum(['cn', 'global']).default('cn').describe('中国站和国际站的钥匙互不通用。').meta({ title: '钥匙是在哪开的', options: { cn: '中国站', global: '国际站' } }),
})

type StepfunSettings = z.infer<typeof stepfunSettingsSchema>

export const stepfunExtension = defineExtension({
  manifest: {
    id: 'stepfun',
    name: '阶跃星辰',
    provider: true,
    version: '0.0.0',
    description: '阶跃星辰服务商:OpenAI Chat 协议。设置 stepfun.endpoint 两档:cn = https://api.stepfun.com/v1(缺省)、global = https://api.stepfun.ai/v1。思考走 reasoning_effort:Step 5 是 low 到 max,Step 3.7 Flash 是 low / medium / high,Step 3.5 Flash 是 low / high,都关不掉;增量在 reasoning_content。最后一条用户消息之后的思考带回。依据 platform.stepfun.com 的「推理模型」。钥匙先取那个空间的凭证池里 stepfun 第一条没停用的(credentials add providerId=stepfun),池子里没有再读环境变量 STEPFUN_API_KEY / STEP_API_KEY(按这个次序取第一个有值的)(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(stepfun / stepfun-ai);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
    settings: { version: 1, scope: 'space', schema: stepfunSettingsSchema },
  },
  async activate(api) {
    await api.spaces.each(async (space) => {
      const register = (): Promise<() => void> => space.providers.registerWithApiKey({ providerId: 'stepfun', envVar: STEPFUN_API_KEY_ENV, create: (apiKey, address) => new StepfunProvider(apiKey, space.settings.get<StepfunSettings>().endpoint, undefined, address.baseUrl) })
      const registration = { off: await register(), stopped: false, switching: Promise.resolve() }
      space.onDispose(() => { registration.stopped = true })
      space.settings.onChange((_value, keys) => {
        if (!keys.includes('endpoint')) return
        registration.switching = registration.switching.then(async () => {
          if (registration.stopped) return
          registration.off()
          registration.off = await register()
          if (registration.stopped) registration.off()
        }).catch((err: unknown) => { api.log.warn('stepfun endpoint switch failed', { spaceId: space.spaceId, err }) })
      })
    })
  },
})
