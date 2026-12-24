import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { ContractError } from '@onething/contract/contract-define'
import { PROXY_URL_ERRORS, proxyContract, proxyUrlProblem } from '@onething/contract/proxy'
import { defineExtension, invalidInput, type ExtensionDefinition } from '@onething/backend-next/extension'
import { CONNECTIVITY_URL_ENV, checkConnectivity, connectivityUrlFrom } from './proxy-check.js'
import { environmentProxyOf, proxyStateOf } from './proxy-route.js'
import { ProxyRouter } from './proxy-router.js'
import { PROXY_SETTINGS_VERSION, proxySettingsSchema, type ProxySettings } from './proxy-settings.js'

export interface ProxyExports extends Record<string, unknown> {
  carriesThroughProxy(target: URL): boolean
}

export function createProxyExtension(env: Readonly<Record<string, string | undefined>>): ExtensionDefinition {
  return defineExtension({
    manifest: {
      id: 'proxy',
      name: '网络代理',
      version: '0.0.0',
      description: '这台机器的出网代理:设置 proxy 那一节全局一份(scope global):{ source, enabled, url, bypass }。source 是 environment(缺省,从没存过)时照启动时的环境变量 HTTPS_PROXY / HTTP_PROXY / NO_PROXY(小写优先),是 settings 时以设置为准:开着走 url 那台代理(http:// 与 https:// 用 undici 的 ProxyAgent,http 目标不开隧道、按绝对地址转发;socks5:// 每个目标一只 Socks5ProxyAgent),bypass 里的地址直连,关着一律直连;回环地址(localhost、*.localhost、127.0.0.0/8、::1)永远直连。激活时把一只按请求分路的 undici Dispatcher 装成进程的全局 dispatcher —— 后端进程里经全局 fetch 出去的请求(官方 SDK 的模型请求、订阅登录与令牌刷新、余额、MCP 的 Streamable HTTP、微信、下载)都经过它,每次请求现看此刻的设置;设置一改换掉代理那一只(旧的等在飞的请求走完再关),不用重启。不改 process.env,终端里的 shell 与扩展起的子进程照旧拿原来的环境变量。停用时把全局 dispatcher 换回激活前那一只。内置名册里排第一个,先于别的内置扩展激活(那些扩展激活时就可能出网)。契约 proxy:state 查询(此刻照的设置与来源)、set 命令(存成 source settings;开着时 url 要是 http / https / socks5 带主机名的网址,不合就拒)、test 查询(经同一条路 GET 连通性检查地址,10 秒超时,答通或原因码;环境变量 ONETHING_NEXT_CONNECTIVITY_URL 是 http(s) 网址时换掉检查地址,给测试与门用)。日志不记代理地址。交给别的扩展 carriesThroughProxy(url):这个网址此刻走不走代理。',
      settings: { version: PROXY_SETTINGS_VERSION, scope: 'global', schema: proxySettingsSchema },
    },
    activate(api): ProxyExports {
      const environment = environmentProxyOf(env)
      const router = new ProxyRouter(environment)
      const settings = (): ProxySettings => api.settings.get<ProxySettings>()
      const apply = (): void => {
        const current = settings()
        router.use(current)
        api.log.info('proxy applied', { source: current.source, enabled: current.source === 'settings' ? current.enabled : null })
      }
      apply()
      const previous = getGlobalDispatcher()
      setGlobalDispatcher(router)
      api.onDispose(() => {
        if (getGlobalDispatcher() === router) setGlobalDispatcher(previous)
        void router.close()
      })
      api.settings.onChange(apply)
      const checkUrl = connectivityUrlFrom(env[CONNECTIVITY_URL_ENV], api.log)
      const routes = new Hono()
      routes.post('/api/proxy/state', zValidator('json', proxyContract.queries.state.input, invalidInput), (c) => c.json(proxyStateOf(settings(), environment)))
      routes.post('/api/proxy/set', zValidator('json', proxyContract.commands.set.input, invalidInput), async (c) => {
        const input = c.req.valid('json')
        const shown = proxyStateOf(settings(), environment)
        const next = { source: 'settings' as const, enabled: input.enabled, url: (input.url ?? shown.url).trim(), bypass: (input.bypass ?? shown.bypass).trim() }
        const problem = proxyUrlProblem(next.enabled, next.url)
        if (problem !== null) throw new ContractError(problem, PROXY_URL_ERRORS[problem])
        await api.settings.patch(next)
        return c.json(proxyStateOf(settings(), environment))
      })
      routes.post('/api/proxy/test', zValidator('json', proxyContract.queries.test.input, invalidInput), async (c) => c.json(await checkConnectivity({
        url: checkUrl, route: router.routeFor(checkUrl), throughProxy: router.carriesThroughProxy(checkUrl), clock: api.clock,
      })))
      api.http.mount(routes, [proxyContract])
      return { carriesThroughProxy: (target) => router.carriesThroughProxy(target) }
    },
  })
}

export const proxyExtension = createProxyExtension(process.env)
