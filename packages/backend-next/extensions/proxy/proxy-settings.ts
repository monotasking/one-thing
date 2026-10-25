import { z } from 'zod'
import { PROXY_URL_ERRORS, proxySourceSchema, proxyUrlProblem, type ProxySource } from '@onething/contract/proxy'

export const PROXY_SETTINGS_VERSION = 1

export const proxySettingsSchema = z.object({
  source: proxySourceSchema.default('environment').describe('environment:照启动时的环境变量 HTTPS_PROXY / HTTP_PROXY / NO_PROXY,下面三格不看(从没存过就是它);settings:照下面三格。'),
  enabled: z.boolean().default(false).describe('开着:出网走 url 那台代理(bypass 里的地址与回环地址直连);关着:一律直连。'),
  url: z.string().default('').describe('代理地址,http://、https:// 或 socks5:// 开头,例如 http://127.0.0.1:7890;可以带 用户名:密码@。关着时可以没填完。'),
  bypass: z.string().default('').describe('不走代理的地址,用分号或逗号分隔,例如 localhost;127.0.0.1;*.local。'),
}).superRefine((settings, ctx) => {
  if (settings.source !== 'settings') return
  const problem = proxyUrlProblem(settings.enabled, settings.url)
  if (problem !== null) ctx.addIssue({ code: 'custom', path: ['url'], message: PROXY_URL_ERRORS[problem] })
})

export interface ProxySettings extends Record<string, unknown> {
  readonly source: ProxySource
  readonly enabled: boolean
  readonly url: string
  readonly bypass: string
}
