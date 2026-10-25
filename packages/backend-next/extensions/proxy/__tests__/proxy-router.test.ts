import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici'
import { OpenAIChatProvider, type ModelInfo } from '@onething/backend-next/provider'
import { environmentProxyOf } from '../proxy-route.js'
import { ProxyRouter } from '../proxy-router.js'
import type { ProxySettings } from '../proxy-settings.js'
import { CHAT_REPLY, startFakeProxy, startFakeSocks5, startUpstream, type FakeProxy, type Upstream } from './proxy-rig.js'

const NO_ENVIRONMENT = environmentProxyOf({})

class ProxiedChatProvider extends OpenAIChatProvider {
  readonly id = 'proxied'

  catalog(): readonly ModelInfo[] {
    return []
  }
}

const opened: Array<{ close(): Promise<void> }> = []
const state: { previous: Dispatcher | null; router: ProxyRouter | null } = { previous: null, router: null }

beforeEach(() => {
  state.previous = getGlobalDispatcher()
})

afterEach(async () => {
  if (state.previous !== null) setGlobalDispatcher(state.previous)
  await state.router?.destroy()
  state.router = null
  for (const server of opened.splice(0)) await server.close()
})

function install(router: ProxyRouter): ProxyRouter {
  state.router = router
  setGlobalDispatcher(router)
  return router
}

async function track<T extends { close(): Promise<void> }>(server: Promise<T>): Promise<T> {
  const ready = await server
  opened.push(ready)
  return ready
}

const viaSettings = (url: string, fields: Partial<ProxySettings> = {}): ProxySettings => ({ source: 'settings', enabled: true, url, bypass: '', ...fields })

async function textOf(url: string): Promise<string> {
  return (await fetch(url)).text()
}

describe('ProxyRouter:装成全局 dispatcher 后,全局 fetch 每次请求现看设置', () => {
  it('开着的 http 代理:http 目标按绝对地址转发(不开隧道),https 目标开 CONNECT 隧道', async () => {
    const proxy = await track(startFakeProxy())
    install(new ProxyRouter(NO_ENVIRONMENT)).use(viaSettings(proxy.url))
    expect(await textOf('http://model.proxy.test/v1/models')).toBe('answered model.proxy.test/v1/models')
    await expect(fetch('https://secure.proxy.test/v1/models')).rejects.toThrow()
    expect(proxy.forwarded).toEqual(['GET http://model.proxy.test/v1/models'])
    expect(proxy.tunnels).toEqual(['secure.proxy.test:443'])
  })

  it('回环地址永远直连;命中「不走代理的地址」直连;关掉之后直连 —— 代理一条都没收到', async () => {
    const proxy = await track(startFakeProxy())
    const upstream = await track(startUpstream())
    const router = install(new ProxyRouter(NO_ENVIRONMENT))
    router.use(viaSettings(proxy.url))
    expect(await textOf(`http://127.0.0.1:${upstream.port}/loopback`)).toBe('answered 127.0.0.1:' + upstream.port + '/loopback')
    expect(await textOf(`http://localhost:${upstream.port}/named`)).toContain('/named')
    expect(proxy.forwarded).toEqual([])
    expect(await textOf(`http://0.0.0.0:${upstream.port}/through`)).toBe(`answered 0.0.0.0:${upstream.port}/through`)
    expect(proxy.forwarded).toEqual([`GET http://0.0.0.0:${upstream.port}/through`])
    expect(upstream.seen).toEqual(['GET /loopback', 'GET /named'])
    router.use(viaSettings(proxy.url, { bypass: 'localhost; 0.0.0.0' }))
    expect(await textOf(`http://0.0.0.0:${upstream.port}/bypassed`)).toContain('/bypassed')
    router.use(viaSettings(proxy.url, { enabled: false }))
    expect(await textOf(`http://0.0.0.0:${upstream.port}/disabled`)).toContain('/disabled')
    expect(proxy.forwarded).toHaveLength(1)
    expect(upstream.seen).toEqual(['GET /loopback', 'GET /named', 'GET /bypassed', 'GET /disabled'])
  })

  it('换一台代理不用重来:下一次请求就走新的;旧的那一条在飞的流照旧走完', async () => {
    const first = await track(startFakeProxy())
    const second = await track(startFakeProxy())
    const router = install(new ProxyRouter(NO_ENVIRONMENT))
    router.use(viaSettings(first.url))
    const inFlight = await fetch('http://model.proxy.test/v1/chat/completions', { method: 'POST', body: '{}' })
    router.use(viaSettings(second.url))
    expect(await textOf('http://model.proxy.test/after-switch')).toBe('answered model.proxy.test/after-switch')
    expect(await inFlight.text()).toContain(CHAT_REPLY[1])
    expect(first.forwarded).toEqual(['POST http://model.proxy.test/v1/chat/completions'])
    expect(second.forwarded).toEqual(['GET http://model.proxy.test/after-switch'])
  })

  it('从没存过:照启动时的环境变量(HTTP_PROXY / NO_PROXY);环境里没有代理就直连', async () => {
    const proxy = await track(startFakeProxy())
    const upstream = await track(startUpstream())
    const environment: ProxySettings = { source: 'environment', enabled: false, url: '', bypass: '' }
    const withEnv = install(new ProxyRouter(environmentProxyOf({ HTTP_PROXY: proxy.url, NO_PROXY: '0.0.0.0' })))
    withEnv.use(environment)
    expect(await textOf('http://env.proxy.test/hello')).toBe('answered env.proxy.test/hello')
    expect(await textOf(`http://0.0.0.0:${upstream.port}/no-proxy`)).toContain('/no-proxy')
    expect(proxy.forwarded).toEqual(['GET http://env.proxy.test/hello'])
    expect(upstream.seen).toEqual(['GET /no-proxy'])
    await withEnv.destroy()
    const without = install(new ProxyRouter(NO_ENVIRONMENT))
    without.use(environment)
    expect(await textOf(`http://0.0.0.0:${upstream.port}/plain`)).toContain('/plain')
    expect(proxy.forwarded).toHaveLength(1)
  })

  it('socks5 代理:每个目标各走自己的隧道(undici 的 Socks5ProxyAgent 一只只认第一个目标,这里每个目标一只)', async () => {
    const socks = await track(startFakeSocks5())
    const a: Upstream = await track(startUpstream())
    const b: Upstream = await track(startUpstream())
    install(new ProxyRouter(NO_ENVIRONMENT)).use(viaSettings(socks.url))
    expect(await textOf(`http://alpha.proxy.test:${a.port}/a`)).toBe(`answered alpha.proxy.test:${a.port}/a`)
    expect(await textOf(`http://beta.proxy.test:${b.port}/b`)).toBe(`answered beta.proxy.test:${b.port}/b`)
    expect(a.seen).toEqual(['GET /a'])
    expect(b.seen).toEqual(['GET /b'])
    expect(socks.targets).toEqual([`alpha.proxy.test:${a.port}`, `beta.proxy.test:${b.port}`])
  })

  it('官方 SDK 不传 fetch 时用全局 fetch:一次模型请求经过代理,流式回答原样拼回来', async () => {
    const proxy: FakeProxy = await track(startFakeProxy())
    install(new ProxyRouter(NO_ENVIRONMENT)).use(viaSettings(proxy.url))
    const provider = new ProxiedChatProvider({ baseUrl: 'http://model.proxy.test/v1', apiKey: 'sk-test', maxRetries: 0 })
    const texts: string[] = []
    const result = await provider.streamTurn(
      { modelId: 'any', system: '', messages: [{ id: 'u1', role: 'user', content: [{ kind: 'text', text: 'hi' }] }], tools: [], params: {}, signal: new AbortController().signal },
      { partStart: () => {}, chunk: (_index, text) => { texts.push(text) }, partEnd: () => {} },
    )
    expect(result.finish).toBe('stop')
    expect(texts.join('')).toBe(CHAT_REPLY.join(''))
    expect(proxy.forwarded).toEqual(['POST http://model.proxy.test/v1/chat/completions'])
  })
})
