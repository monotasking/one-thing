import { z } from 'zod'
import { defineExtension } from '@onething/backend-next/extension'
import { OPENCODE_BASE_URLS, OpencodeProvider } from './opencode-provider.js'
import { opencodeGoUsage } from './opencode-usage.js'

export const OPENCODE_API_KEY_ENV = 'OPENCODE_API_KEY'

export const opencodeSettingsSchema = z.object({
  endpoint: z.enum(['zen', 'go']).default('zen').describe('两边用同一把钥匙;订了 Go 就选 Go,不然会按用量扣余额。').meta({ title: '付费方式', options: { zen: '按用量付费', go: 'Go 订阅' } }),
})

type OpencodeSettings = z.infer<typeof opencodeSettingsSchema>

export const opencodeExtension = defineExtension({
  manifest: {
    id: 'opencode',
    name: 'OpenCode',
    provider: true,
    version: '0.0.0',
    description: 'OpenCode 网关服务商。设置 opencode.endpoint 两档:zen = 按用量 https://opencode.ai/inference(缺省)、go = Go 订阅 https://opencode.ai/inference/go,同一把钥匙。一家里四种协议,按型号各走原生的那种:claude- 走 Anthropic Messages(带提示缓存标记),gpt- / grok- / muse- / subq- 走 OpenAI Responses,gemini- 走 generateContent,其余走 OpenAI Chat;只认思考预算的老 Claude(4.5 一代)也走 Chat,由网关翻译。换了服务地址就全部走 Chat。每个请求带 x-opencode-session(第一条消息 id 的指纹,同一会话不变)与 User-Agent onething,Go 要求客户端这样做。免费型号官方只给 OpenCode 自己的客户端用,不列:zen 里标价为 0 的(含 big-pickle)与 -free 结尾的。能不能关思考看清单的 toggle 与 effort 里的 none;清单没说但 Claude 官方能关的几款(Sonnet 5.5、Haiku 5.5、Opus 5、Sonnet 5、4 代)也给关。依据 opencode.ai/docs/zen 与 /docs/go。钥匙先取那个空间的凭证池里 opencode 第一条没停用的(credentials add providerId=opencode),池子里没有再读环境变量 OPENCODE_API_KEY(只在缺省空间)。资料表抄 2026-12-24 的 models.dev(opencode / opencode-go);有钥匙时从 GET <服务地址>/models 现拉。选了 Go 时 credentials balance 查订阅限额:GET https://opencode.ai/inference/go/v1/usage,答 5 小时、每周、每月三个窗口各用掉百分之几与重置时刻;按用量付费没有这个接口。',
    settings: { version: 1, scope: 'space', schema: opencodeSettingsSchema },
  },
  async activate(api) {
    await api.spaces.each(async (space) => {
      const register = (): Promise<() => void> => space.providers.registerWithApiKey({ providerId: 'opencode', envVar: OPENCODE_API_KEY_ENV, create: (apiKey, address) => new OpencodeProvider(apiKey, space.settings.get<OpencodeSettings>().endpoint, undefined, address.baseUrl), ...(space.settings.get<OpencodeSettings>().endpoint === 'go' ? { balance: opencodeGoUsage(OPENCODE_BASE_URLS.go) } : {}) })
      const registration = { off: await register(), stopped: false, switching: Promise.resolve() }
      space.onDispose(() => { registration.stopped = true })
      space.settings.onChange((_value, keys) => {
        if (!keys.includes('endpoint')) return
        registration.switching = registration.switching.then(async () => {
          if (registration.stopped) return
          registration.off()
          registration.off = await register()
          if (registration.stopped) registration.off()
        }).catch((err: unknown) => { api.log.warn('opencode endpoint switch failed', { spaceId: space.spaceId, err }) })
      })
    })
  },
})
