import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const PROXY_URL_PROTOCOLS = ['http:', 'https:', 'socks5:'] as const

export const CONNECTIVITY_CHECK_TIMEOUT_MS = 10_000

export const PROXY_URL_ERRORS = {
  PROXY_URL_REQUIRED: '开着代理就要填代理地址',
  PROXY_URL_INVALID: '代理地址不是一个能解析的网址,要写成 http://127.0.0.1:7890 这样,带主机名',
  PROXY_URL_PROTOCOL: '代理地址只能以 http://、https:// 或 socks5:// 开头',
} as const

export type ProxyUrlProblem = keyof typeof PROXY_URL_ERRORS

export function proxyUrlProblem(enabled: boolean, url: string): ProxyUrlProblem | null {
  if (!enabled) return null
  const trimmed = url.trim()
  if (trimmed.length === 0) return 'PROXY_URL_REQUIRED'
  const parsed = parsedUrlOrNull(trimmed)
  if (parsed === null) return 'PROXY_URL_INVALID'
  if (!(PROXY_URL_PROTOCOLS as readonly string[]).includes(parsed.protocol)) return 'PROXY_URL_PROTOCOL'
  if (parsed.hostname.length === 0) return 'PROXY_URL_INVALID'
  return null
}

function parsedUrlOrNull(text: string): URL | null {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

export const proxySourceSchema = z.enum(['environment', 'settings'])

export type ProxySource = z.infer<typeof proxySourceSchema>

export const proxyStateSchema = z.object({
  source: proxySourceSchema,
  enabled: z.boolean(),
  url: z.string(),
  bypass: z.string(),
})

export type ProxyState = z.infer<typeof proxyStateSchema>

export const proxyRouteSchema = z.enum(['proxy', 'environment', 'direct'])

export type ProxyRoute = z.infer<typeof proxyRouteSchema>

export const CONNECTIVITY_FAILURES = ['timeout', 'proxy_unreachable', 'proxy_rejected', 'unreachable', 'http', 'failed'] as const

export type ConnectivityFailure = (typeof CONNECTIVITY_FAILURES)[number]

export const connectivityCheckSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), route: proxyRouteSchema, status: z.number().int(), ms: z.number() }),
  z.object({ ok: z.literal(false), route: proxyRouteSchema, failure: z.enum(CONNECTIVITY_FAILURES), status: z.number().int().nullable(), detail: z.string().nullable(), ms: z.number() }),
])

export type ConnectivityCheck = z.infer<typeof connectivityCheckSchema>

export const proxyContract = defineContract('proxy', '这台机器的出网代理(扩展 proxy 的):全局一份,不按空间分,存在设置 proxy 那一节。后端进程里经 fetch 出去的请求(各服务商的模型请求、订阅登录与令牌刷新、余额、MCP 的 HTTP、微信、下载)都按它走:回环地址(localhost 与 *.localhost、127.0.0.0/8、::1)永远直连;设置的 source 是 environment(从没存过就是它)时照启动时的环境变量 HTTPS_PROXY / HTTP_PROXY / NO_PROXY(大小写都认,小写优先);source 是 settings 时以设置为准 —— 开着走 url 那台代理(http://、https:// 或 socks5://,地址里可以带 用户名:密码@),bypass 里的地址直连;关着一律直连。改了以后下一次请求就按新的走,不用重启后端;已经在飞的请求照原来的路走完。终端里用户自己的 shell 与扩展起的子进程不受影响(环境变量原样交给它们)。', {
  commands: {
    set: {
      description: '存代理设置(设置 proxy 那一节写成 source settings,发 settings.changed),下一次出网就按它走,答存完之后的 state。enabled 必填;url / bypass 不给就沿用此刻 state 答的值(source environment 时就是环境变量里的值);两格都去掉首尾空白再存。开着时 url 要是 http://、https:// 或 socks5:// 开头、带主机名的网址,不合就拒、设置不动(PROXY_URL_REQUIRED / PROXY_URL_INVALID / PROXY_URL_PROTOCOL);关着时不查 url,没填完的地址也能先关掉。bypass 是用分号或逗号分隔的地址,不区分大小写、不看端口:主机名或 IP 精确匹配;*.example.com 匹配它的子域名;.example.com 匹配它自己和子域名;以 * 结尾的按前缀(192.168.*);<local> 匹配不带点的主机名;单独一个 * 匹配一切。要回到「照环境变量」,用 settings.patch 把 proxy 那一节的 source 写成 environment',
      input: z.object({ enabled: z.boolean(), url: z.string().optional(), bypass: z.string().optional() }),
      output: proxyStateSchema,
    },
  },
  queries: {
    state: {
      description: '此刻出网照的代理设置。source settings:设置里存过,enabled / url / bypass 照设置;source environment:照启动时的环境变量 —— enabled 是环境里有没有代理,url 是 HTTPS_PROXY(没有就是 HTTP_PROXY),bypass 是 NO_PROXY,没有的是空串',
      input: z.object({}),
      output: proxyStateSchema,
    },
    test: {
      description: `试一次连通:经此刻出网的那条路(和别的请求同一台代理、同一套直连规则)GET 连通性检查地址 https://www.gstatic.com/generate_204,${CONNECTIVITY_CHECK_TIMEOUT_MS / 1000} 秒超时,答 2xx 算通。route 说这一次是哪条规矩定的路:proxy(设置里的代理)、environment(环境变量)、direct(直连)。通时带 status 与 ms;不通时带原因码 failure —— timeout(超时还没回应)、proxy_unreachable(连不上代理:地址或端口不对,或代理没在运行)、proxy_rejected(代理拒绝了这次连接:要账号密码、答 407,或不许连这个地址)、unreachable(直连时连不上检查地址)、http(检查地址答了别的状态码,status 是它)、failed(别的原因)—— 与 detail(底层的错误码或原话,没有为 null,不含代理的账号密码)。环境变量 ONETHING_NEXT_CONNECTIVITY_URL 是 http(s) 网址时换掉检查地址(测试与门用)`,
      input: z.object({}),
      output: connectivityCheckSchema,
    },
  },
  signals: {},
  errors: PROXY_URL_ERRORS,
})

export type ProxyContract = typeof proxyContract
