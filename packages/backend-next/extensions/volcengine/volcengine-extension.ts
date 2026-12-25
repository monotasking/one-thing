import { z } from 'zod'
import { defineExtension } from '@onething/backend-next/extension'
import { VolcengineProvider } from './volcengine-provider.js'

export const VOLCENGINE_API_KEY_ENV = 'ARK_API_KEY'

export const volcengineSettingsSchema = z.object({
  endpoint: z.enum(['general', 'coding']).default('general').describe('方舟的钥匙是按量付费的,还是 Coding Plan 编程套餐的;选错了会按量扣费或连不上。').meta({ title: '钥匙是在哪开的', options: { general: '按量付费', coding: 'Coding Plan 编程套餐' } }),
})

type VolcengineSettings = z.infer<typeof volcengineSettingsSchema>

export const volcengineExtension = defineExtension({
  manifest: {
    id: 'volcengine',
    name: '火山方舟 (豆包)',
    provider: true,
    version: '0.0.0',
    description: '火山引擎方舟服务商:OpenAI Chat 协议,豆包 Seed 与方舟上架的 DeepSeek、GLM、Kimi。设置 volcengine.endpoint 两档:general = https://ark.cn-beijing.volces.com/api/v3(缺省)、coding = https://ark.cn-beijing.volces.com/api/coding/v3(月费,单价记 0)。思考强度走 reasoning_effort,关发 thinking { type: disabled };每一轮的 reasoning_content 都带回。豆包 2.0 起回的是思考摘要加一段密文 encrypted_content,密文没有带回,官方说这样不报错但多步工具调用的效果会差一些。依据方舟文档「深度思考」与「Chat API」。钥匙先取那个空间的凭证池里 volcengine 第一条没停用的(credentials add providerId=volcengine),池子里没有再读环境变量 ARK_API_KEY(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(volcengine / volcengine-coding-plan);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
    settings: { version: 1, scope: 'space', schema: volcengineSettingsSchema },
  },
  async activate(api) {
    await api.spaces.each(async (space) => {
      const register = (): Promise<() => void> => space.providers.registerWithApiKey({ providerId: 'volcengine', envVar: VOLCENGINE_API_KEY_ENV, create: (apiKey, address) => new VolcengineProvider(apiKey, space.settings.get<VolcengineSettings>().endpoint, undefined, address.baseUrl) })
      const registration = { off: await register(), stopped: false, switching: Promise.resolve() }
      space.onDispose(() => { registration.stopped = true })
      space.settings.onChange((_value, keys) => {
        if (!keys.includes('endpoint')) return
        registration.switching = registration.switching.then(async () => {
          if (registration.stopped) return
          registration.off()
          registration.off = await register()
          if (registration.stopped) registration.off()
        }).catch((err: unknown) => { api.log.warn('volcengine endpoint switch failed', { spaceId: space.spaceId, err }) })
      })
    })
  },
})
