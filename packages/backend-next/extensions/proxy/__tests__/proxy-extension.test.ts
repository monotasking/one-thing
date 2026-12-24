import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGlobalDispatcher } from 'undici'
import { Client as ContractHttpClient, Transport as ContractHttpTransport, type ContractClient } from '@onething/client-next/client-next'
import { ContractError } from '@onething/contract/contract-define'
import { proxyContract, type ConnectivityCheck } from '@onething/contract/proxy'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { capabilityExtension, type CapabilityExports } from '../../capability/capability-extension.js'
import type { WebFetchProvider } from '../../capability/capability-web-fetch.js'
import { openaiCompatibleExtension } from '../../openai-compatible/openai-compatible-extension.js'
import { CONNECTIVITY_URL_ENV } from '../proxy-check.js'
import { createProxyExtension } from '../proxy-extension.js'
import { CHAT_REPLY, startFakeProxy, startUpstream, unusedPort, type FakeProxy, type ProxyBehaviour, type Upstream } from './proxy-rig.js'

const KEY_ENV = 'ONETHING_NEXT_TEST_PROXY_UPSTREAM_KEY'
const CHECK_URL = 'http://connectivity.proxy.test/generate_204'

const opened: Array<{ close(): Promise<void> }> = []
const worlds: World[] = []

afterEach(async () => {
  for (const world of worlds.splice(0).reverse()) await world.dispose()
  for (const server of opened.splice(0)) await server.close()
  vi.unstubAllEnvs()
})

interface Opened {
  readonly w: World
  readonly proxy: ContractClient<typeof proxyContract>
}

async function open(env: Record<string, string> = {}): Promise<Opened> {
  const w = await buildWorld({ extensions: [createProxyExtension({ [CONNECTIVITY_URL_ENV]: CHECK_URL, ...env }), openaiCompatibleExtension, capabilityExtension], http: true })
  worlds.push(w)
  const proxy = new ContractHttpClient(new ContractHttpTransport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(proxyContract)
  return { w, proxy }
}

async function fakeProxy(behaviour: ProxyBehaviour = 'answer'): Promise<FakeProxy> {
  const proxy = await startFakeProxy(behaviour, ['0.0.0.0'])
  opened.push(proxy)
  return proxy
}

async function upstream(): Promise<Upstream> {
  const server = await startUpstream()
  opened.push(server)
  return server
}

async function rejectionCode(attempt: Promise<unknown>): Promise<string | null> {
  try {
    await attempt
    return null
  } catch (err) {
    return err instanceof ContractError ? err.code : String(err)
  }
}

async function useEndpoint(w: World, id: string, baseUrl: string): Promise<void> {
  vi.stubEnv(KEY_ENV, 'sk-upstream')
  await w.settings.patch('openai-compatible', { endpoints: [{ id, name: id, baseUrl, apiKeyEnv: KEY_ENV, thinkingWire: 'none', models: [{ id: 'm', contextWindow: 8_000, maxOutputTokens: 1_000 }] }] }, 'default')
  for (let attempt = 0; attempt < 400 && !w.providers.has('default', id); attempt++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(w.providers.has('default', id)).toBe(true)
}

async function replyOf(w: World, providerId: string, text: string): Promise<string> {
  const session = await w.sessions.create({ settings: { model: { providerId, modelId: 'm' } } })
  await session.send({ text })
  await session.idle()
  const reply = session.fold().messages.find((message): message is FoldedAssistantMessage => message.role === 'assistant')
  return (reply?.parts ?? []).map((part) => (part.kind === 'text' && typeof part.content === 'string' ? part.content : '')).join('')
}

describe('proxy 扩展:设置、热生效、契约', () => {
  it('从没存过时 state 照启动时的环境变量答 source environment;环境里没有代理就是关着、空串', async () => {
    const { proxy } = await open({ https_proxy: 'http://env-proxy.test:3128', NO_PROXY: 'localhost;*.corp' })
    expect(await proxy.queries.state({})).toEqual({ source: 'environment', enabled: true, url: 'http://env-proxy.test:3128', bypass: 'localhost;*.corp' })
    const bare = await open()
    expect(await bare.proxy.queries.state({})).toEqual({ source: 'environment', enabled: false, url: '', bypass: '' })
  })

  it('set:开着时地址不合就拒、各答一个错误码、设置不动;关着时没填完的地址也存得下;url / bypass 不给沿用此刻的值;存完发 settings.changed', async () => {
    const { w, proxy } = await open({ HTTP_PROXY: 'http://env-proxy.test:8080', no_proxy: 'intranet' })
    expect(await rejectionCode(proxy.commands.set({ enabled: true, url: ' ' }))).toBe('PROXY_URL_REQUIRED')
    expect(await rejectionCode(proxy.commands.set({ enabled: true, url: 'http//nope' }))).toBe('PROXY_URL_INVALID')
    expect(await rejectionCode(proxy.commands.set({ enabled: true, url: 'ftp://127.0.0.1:21' }))).toBe('PROXY_URL_PROTOCOL')
    expect(w.settings.get('proxy')).toEqual({ source: 'environment', enabled: false, url: '', bypass: '' })
    const changed: unknown[] = []
    w.signals.onAny((name, payload) => { if (name === 'settings.changed') changed.push(payload) })
    expect(await proxy.commands.set({ enabled: false })).toEqual({ source: 'settings', enabled: false, url: 'http://env-proxy.test:8080', bypass: 'intranet' })
    expect(await proxy.commands.set({ enabled: false, url: 'http://half', bypass: '  a.test ; b.test ' })).toEqual({ source: 'settings', enabled: false, url: 'http://half', bypass: 'a.test ; b.test' })
    expect(await proxy.commands.set({ enabled: true, url: '  socks5://user:pass@10.0.0.2:1080 ' })).toEqual({ source: 'settings', enabled: true, url: 'socks5://user:pass@10.0.0.2:1080', bypass: 'a.test ; b.test' })
    expect(w.settings.get('proxy')).toEqual({ source: 'settings', enabled: true, url: 'socks5://user:pass@10.0.0.2:1080', bypass: 'a.test ; b.test' })
    expect(changed).toEqual([
      { id: 'proxy', keys: ['bypass', 'source', 'url'], spaceId: null },
      { id: 'proxy', keys: ['bypass', 'url'], spaceId: null },
      { id: 'proxy', keys: ['enabled', 'url'], spaceId: null },
    ])
    await w.settings.patch('proxy', { source: 'environment' })
    expect(await proxy.queries.state({})).toEqual({ source: 'environment', enabled: true, url: 'http://env-proxy.test:8080', bypass: 'intranet' })
  })

  it('本机抓网页也走设置里的代理;内网地址在交给代理之前就拦下', async () => {
    const forwarder = await fakeProxy()
    const { w, proxy } = await open()
    await proxy.commands.set({ enabled: true, url: forwarder.url })
    const { impl } = await (w.host.exportsOf('capability') as CapabilityExports).resolve<WebFetchProvider>({ capabilityId: 'web_fetch', spaceId: 'default' })
    const { signal } = new AbortController()
    await impl.fetchPage({ url: 'http://page.proxy.test/doc', signal }).catch(() => undefined)
    expect(forwarder.forwarded).toEqual(['GET http://page.proxy.test/doc'])
    await expect(impl.fetchPage({ url: 'http://127.0.0.1:9/', signal })).rejects.toMatchObject({ problem: 'internal-address' })
    expect(forwarder.forwarded).toHaveLength(1)
  })

  it('一次模型请求(经服务商扩展、官方 SDK)走设置里的代理;改设置不重启:加进「不走代理的地址」直连、关掉直连、再开又走代理', async () => {
    const forwarder = await fakeProxy()
    const target = await upstream()
    const { w, proxy } = await open()
    await useEndpoint(w, 'via-proxy', 'http://model.proxy.test/v1')
    await proxy.commands.set({ enabled: true, url: forwarder.url })
    expect(await replyOf(w, 'via-proxy', '你好')).toBe(CHAT_REPLY.join(''))
    expect(forwarder.forwarded).toEqual(['POST http://model.proxy.test/v1/chat/completions'])

    await useEndpoint(w, 'direct-able', `http://0.0.0.0:${target.port}/v1`)
    expect(await replyOf(w, 'direct-able', '经代理')).toBe(CHAT_REPLY.join(''))
    expect(forwarder.forwarded.at(-1)).toBe(`POST http://0.0.0.0:${target.port}/v1/chat/completions`)
    expect(target.seen).toEqual(['POST /v1/chat/completions'])

    await proxy.commands.set({ enabled: true, bypass: '0.0.0.0' })
    expect(await replyOf(w, 'direct-able', '绕开')).toBe(CHAT_REPLY.join(''))
    await proxy.commands.set({ enabled: false, bypass: '' })
    expect(await replyOf(w, 'direct-able', '关掉')).toBe(CHAT_REPLY.join(''))
    expect(forwarder.forwarded).toHaveLength(2)
    expect(target.seen).toHaveLength(3)

    await proxy.commands.set({ enabled: true })
    expect(await replyOf(w, 'direct-able', '再开')).toBe(CHAT_REPLY.join(''))
    expect(forwarder.forwarded).toHaveLength(3)
  })

  it('test:经同一台代理 GET 连通性检查地址,通了答 route proxy 与 status;代理连不上 / 要认证 / 检查地址答 500 各答原因码', async () => {
    const forwarder = await fakeProxy()
    const { proxy } = await open()
    await proxy.commands.set({ enabled: true, url: forwarder.url })
    expect(await proxy.queries.test({})).toMatchObject({ ok: true, route: 'proxy', status: 204 })
    expect(forwarder.forwarded).toEqual([`GET ${CHECK_URL}`])

    await proxy.commands.set({ enabled: true, url: `http://127.0.0.1:${await unusedPort()}` })
    expect(await proxy.queries.test({})).toMatchObject({ ok: false, route: 'proxy', failure: 'proxy_unreachable', detail: 'ECONNREFUSED', status: null })

    const guarded = await fakeProxy('auth-required')
    await proxy.commands.set({ enabled: true, url: guarded.url })
    expect(await proxy.queries.test({})).toMatchObject({ ok: false, route: 'proxy', failure: 'proxy_rejected', status: 407 })

    const failing = await open({ [CONNECTIVITY_URL_ENV]: 'http://connectivity.proxy.test/status-500' })
    await failing.proxy.commands.set({ enabled: true, url: forwarder.url })
    expect(await failing.proxy.queries.test({})).toMatchObject({ ok: false, route: 'proxy', failure: 'http', status: 500 })
  })

  it('test:直连时连不上答 unreachable;从没存过时走环境变量那条路答 route environment;10 秒没回应答 timeout', async () => {
    const closedPort = await unusedPort()
    const direct = await open({ [CONNECTIVITY_URL_ENV]: `http://127.0.0.1:${closedPort}/generate_204` })
    await direct.proxy.commands.set({ enabled: false })
    expect(await direct.proxy.queries.test({})).toMatchObject({ ok: false, route: 'direct', failure: 'unreachable', detail: 'ECONNREFUSED' })

    const forwarder = await fakeProxy()
    const viaEnvironment = await open({ HTTP_PROXY: forwarder.url })
    expect(await viaEnvironment.proxy.queries.test({})).toMatchObject({ ok: true, route: 'environment', status: 204 })
    expect(forwarder.forwarded).toEqual([`GET ${CHECK_URL}`])

    const silent = await fakeProxy('silent')
    const stalled = await open()
    await stalled.proxy.commands.set({ enabled: true, url: silent.url })
    const pending: Promise<ConnectivityCheck> = stalled.proxy.queries.test({})
    for (let attempt = 0; attempt < 400 && silent.forwarded.length === 0; attempt++) await new Promise((resolve) => setTimeout(resolve, 5))
    stalled.w.clock.advance(10_000)
    expect(await pending).toMatchObject({ ok: false, route: 'proxy', failure: 'timeout', ms: 10_000 })
  })

  it('激活时装成进程的全局 dispatcher,停用时换回激活前那一只', async () => {
    const before = getGlobalDispatcher()
    const { w } = await open()
    expect(getGlobalDispatcher()).not.toBe(before)
    await w.host.deactivate('proxy')
    expect(getGlobalDispatcher()).toBe(before)
  })
})
