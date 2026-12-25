import { z } from 'zod'
import { defineExtension } from '@onething/backend-next/extension'
import { MinimaxProvider } from './minimax-provider.js'

export const MINIMAX_API_KEY_ENV = 'MINIMAX_API_KEY'

export const minimaxSettingsSchema = z.object({
  endpoint: z.enum(['cn', 'global']).default('cn').describe('中国站和国际站的钥匙互不通用。').meta({ title: '钥匙是在哪开的', options: { cn: '中国站', global: '国际站' } }),
})

type MinimaxSettings = z.infer<typeof minimaxSettingsSchema>

export const minimaxExtension = defineExtension({
  manifest: {
    id: 'minimax',
    name: 'MiniMax',
    provider: true,
    version: '0.0.0',
    description: 'MiniMax 服务商:OpenAI Chat 协议。设置 minimax.endpoint 两档:cn = https://api.minimax.cn/v1(缺省)、global = https://api.minimax.io/v1;按量与 Token Plan 的钥匙用同一个地址。M4 与 M3.1 一直思考,强度走 reasoning_effort(low 到 max,缺省 max);M3 只有开关,DeepSeek-Flash 关得掉,关发 thinking { type: disabled }。每一轮的 reasoning_content 都带回。依据 platform.minimax.io 的 OpenAI SDK 页。钥匙先取那个空间的凭证池里 minimax 第一条没停用的(credentials add providerId=minimax),池子里没有再读环境变量 MINIMAX_API_KEY(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(minimax-cn / minimax);有钥匙时核心从 GET <服务地址>/models 现拉,与 models.dev、资料表合并。服务地址可经 models.setProviderBaseUrl 按空间换。',
    settings: { version: 1, scope: 'space', schema: minimaxSettingsSchema },
  },
  async activate(api) {
    await api.spaces.each(async (space) => {
      const register = (): Promise<() => void> => space.providers.registerWithApiKey({ providerId: 'minimax', envVar: MINIMAX_API_KEY_ENV, create: (apiKey, address) => new MinimaxProvider(apiKey, space.settings.get<MinimaxSettings>().endpoint, undefined, address.baseUrl) })
      const registration = { off: await register(), stopped: false, switching: Promise.resolve() }
      space.onDispose(() => { registration.stopped = true })
      space.settings.onChange((_value, keys) => {
        if (!keys.includes('endpoint')) return
        registration.switching = registration.switching.then(async () => {
          if (registration.stopped) return
          registration.off()
          registration.off = await register()
          if (registration.stopped) registration.off()
        }).catch((err: unknown) => { api.log.warn('minimax endpoint switch failed', { spaceId: space.spaceId, err }) })
      })
    })
  },
})
