import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { modelsContract } from '@onething/contract/models'
import { openaiCompatibleContract } from '@onething/contract/openai-compatible'
import { Provider, ProviderHttpError, defineExtension, type ApiKeySource, type ExtensionApi, type ModelInfo, type OAuthFlow, type ProviderCapabilities, type ProviderStreamResult } from '@onething/backend-next/extension'
import { kimiExtension } from '../extensions/kimi/kimi-extension.js'
import { openaiCompatibleExtension } from '../extensions/openai-compatible/openai-compatible-extension.js'
import { buildWorld, type World } from '../session/__tests__/session-world.js'

const PROBE_KEY_ENV = 'ONETHING_NEXT_TEST_PROBE_KEY'
const PROBE_MODEL: ModelInfo = { id: 'probe-1', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 1, output: 2 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } }

let world: World | null = null
const seenKeys: string[] = []
beforeEach(() => {
  seenKeys.length = 0
  process.env[PROBE_KEY_ENV] = 'sk-env'
})
afterEach(async () => {
  delete process.env[PROBE_KEY_ENV]
  await world?.dispose()
  world = null
})

class KeyProbe extends Provider {
  readonly id = 'keyed'
  readonly capabilities: ProviderCapabilities = { tools: false, reasoning: false, imageOutput: false }

  constructor(readonly apiKey: string) {
    super()
  }

  catalog(): readonly ModelInfo[] {
    return [PROBE_MODEL]
  }

  async streamTurn(): Promise<ProviderStreamResult> {
    if (this.apiKey.length === 0) throw new ProviderHttpError(this.id, 401, '没有配置这家服务商的 API 钥匙')
    seenKeys.push(this.apiKey)
    return { finish: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [] }
  }
}

class AccessProbe extends Provider {
  readonly id = 'plan'
  readonly capabilities: ProviderCapabilities = { tools: false, reasoning: false, imageOutput: false }

  constructor(private readonly access: ApiKeySource) {
    super()
  }

  catalog(): readonly ModelInfo[] {
    return [{ ...PROBE_MODEL, id: 'plan-1' }]
  }

  async streamTurn(): Promise<ProviderStreamResult> {
    seenKeys.push(await this.access.current())
    return { finish: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [] }
  }
}

const unusedFlow: OAuthFlow = {
  callbackPath: '/callback',
  preferredPorts: [],
  begin: () => Promise.reject(new Error('测试不走浏览器登录')),
  finish: () => Promise.reject(new Error('测试不走浏览器登录')),
  refresh: () => Promise.reject(new Error('令牌没过期,不该刷新')),
}

const probeExtension = defineExtension({
  manifest: { id: 'probe', name: '探针', version: '0', description: '测试用:一家要钥匙的服务商 keyed 与一家 OAuth 的 plan,都按顶层写法登记' },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'keyed', envVar: PROBE_KEY_ENV, create: (apiKey) => new KeyProbe(apiKey) })
    api.providers.registerWithOAuth({ providerId: 'plan', flow: unusedFlow, create: (access) => new AccessProbe(access) })
  },
})

const clientOf = (w: World): Client => new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
const modelsIn = async (w: World, spaceId?: string) => clientOf(w).of(modelsContract).queries.list(spaceId === undefined ? {} : { spaceId })
const endpoint = (id: string) => ({ id, name: id, baseUrl: 'http://127.0.0.1:9/v1', thinkingWire: 'none', models: [{ id: 'm1', contextWindow: 8_000, maxOutputTokens: 1_000 }] })

async function turn(w: World, spaceId: string, providerId: string, modelId: string): Promise<{ outcome: string | undefined; error: string | null }> {
  const session = await w.sessions.create({ spaceId, settings: { model: { providerId, modelId } } })
  await session.send({ text: '你好' })
  const result = await session.idle()
  const failure = (await session.records()).find((record) => record.type === 'request/error')
  return { outcome: result?.outcome, error: failure?.type === 'request/error' ? failure.data.error.message : null }
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}

describe('服务商按空间', () => {
  it('registerWithApiKey 每个空间各登记一份:钥匙取那个空间的池子,不回落别的空间;环境变量只在缺省空间生效;一个空间换钥匙只重建那个空间的实例', async () => {
    const w = world = await buildWorld({ extensions: [probeExtension] })
    await w.spaces.create({ id: 'work', name: '工作' })
    await w.spaces.create({ id: 'other', name: '另一个' })
    await w.credentials.of('work').add({ providerId: 'keyed', secret: 'sk-work' })
    expect(await turn(w, 'default', 'keyed', 'probe-1')).toEqual({ outcome: 'completed', error: null })
    expect(await turn(w, 'work', 'keyed', 'probe-1')).toEqual({ outcome: 'completed', error: null })
    expect(await turn(w, 'other', 'keyed', 'probe-1')).toEqual({ outcome: 'failed', error: expect.stringContaining('没有配置这家服务商的 API 钥匙') })
    expect(seenKeys).toEqual(['sk-env', 'sk-work'])

    const before = { work: w.providers.get('work', 'keyed'), default: w.providers.get('default', 'keyed'), other: w.providers.get('other', 'keyed') }
    await w.credentials.of('other').add({ providerId: 'keyed', secret: 'sk-other' })
    await waitFor(() => w.providers.get('other', 'keyed') !== before.other)
    expect([w.providers.get('work', 'keyed'), w.providers.get('default', 'keyed')]).toEqual([before.work, before.default])
    expect(await turn(w, 'other', 'keyed', 'probe-1')).toEqual({ outcome: 'completed', error: null })
    expect(seenKeys).toEqual(['sk-env', 'sk-work', 'sk-other'])
  })

  it('环境变量给几个名字时按次序取第一个有值的,空白当没有;池子里有钥匙就用池子的', async () => {
    const several = defineExtension({
      manifest: { id: 'several', name: '几个名字', version: '0', description: '测试用', provider: true },
      async activate(api) {
        await api.providers.registerWithApiKey({ providerId: 'keyed', envVar: ['ONETHING_NEXT_TEST_UNSET_KEY', 'ONETHING_NEXT_TEST_BLANK_KEY', PROBE_KEY_ENV], create: (apiKey) => new KeyProbe(apiKey) })
      },
    })
    process.env.ONETHING_NEXT_TEST_BLANK_KEY = ' '
    try {
      const w = world = await buildWorld({ extensions: [several] })
      expect(await turn(w, 'default', 'keyed', 'probe-1')).toEqual({ outcome: 'completed', error: null })
      const before = w.providers.get('default', 'keyed')
      await w.credentials.of('default').add({ providerId: 'keyed', secret: 'sk-pool' })
      await waitFor(() => w.providers.get('default', 'keyed') !== before)
      expect(await turn(w, 'default', 'keyed', 'probe-1')).toEqual({ outcome: 'completed', error: null })
      expect(seenKeys).toEqual(['sk-env', 'sk-pool'])
    } finally {
      delete process.env.ONETHING_NEXT_TEST_BLANK_KEY
    }
  })

  it('OAuth 登录按空间:登录流程全局只登记一次;登进 work 的令牌只在 work 的会话里用得上,缺省空间答没登录', async () => {
    const w = world = await buildWorld({ extensions: [probeExtension] })
    await w.spaces.create({ id: 'work', name: '工作' })
    await w.credentials.of('work').saveLogin('plan', { account: { subject: 'user-1' }, registration: {}, token: { accessToken: 'at-work', refreshToken: 'rt-work', expiresAt: 9_999_999_999_999, scopes: [] } })
    expect(await turn(w, 'work', 'plan', 'plan-1')).toEqual({ outcome: 'completed', error: null })
    expect(await turn(w, 'default', 'plan', 'plan-1')).toEqual({ outcome: 'failed', error: expect.stringContaining('没有登录这家服务商') })
    expect(seenKeys).toEqual(['at-work'])
  })

  it('models.list、换模型的校验与 api.models.info 按空间:端点与档位按空间不同,列出来的就不同;没钥匙的服务商照样列;info 按 where 给的空间或会话所在的空间答', async () => {
    let api: ExtensionApi | null = null
    const peek = defineExtension({ manifest: { id: 'peek', name: '看', version: '0', description: '测试用:拿到 api' }, activate(extensionApi) { api = extensionApi } })
    const w = world = await buildWorld({ http: true, extensions: [probeExtension, openaiCompatibleExtension, kimiExtension, peek] })
    await w.spaces.create({ id: 'work', name: '工作' })
    await w.settings.patch('openai-compatible', { endpoints: [endpoint('local-x')] }, 'work')
    await w.settings.patch('kimi', { endpoint: 'coding' }, 'work')
    await waitFor(() => w.providers.has('work', 'local-x') && w.providers.has('work', 'kimi') && w.providers.get('work', 'kimi').model('k3') !== null)
    const atWork = await modelsIn(w, 'work')
    const atHome = await modelsIn(w)
    const idsOf = (listed: typeof atWork, providerId: string) => listed.models.filter((model) => model.providerId === providerId).map((model) => model.id)
    expect(atWork.providers.map((provider) => provider.id)).toContain('local-x')
    expect(atHome.providers.map((provider) => provider.id)).not.toContain('local-x')
    expect([idsOf(atWork, 'kimi').includes('k3'), idsOf(atHome, 'kimi').includes('k3'), idsOf(atHome, 'kimi').includes('kimi-k3')]).toEqual([true, false, true])
    expect(atHome.providers.map((provider) => provider.id)).toEqual(expect.arrayContaining(['keyed', 'plan']))

    const home = await w.sessions.create({})
    const work = await w.sessions.create({ spaceId: 'work' })
    await expect(home.configure({ set: { model: { providerId: 'local-x', modelId: 'm1' } } })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    await work.configure({ set: { model: { providerId: 'local-x', modelId: 'm1' } } })
    expect(work.task().settings).toMatchObject({ providerId: 'local-x', modelId: 'm1' })

    expect(api!.models.info('kimi', 'k3', { spaceId: 'work' })).toMatchObject({ id: 'k3' })
    expect(api!.models.info('kimi', 'k3', { sessionId: work.id })).toMatchObject({ id: 'k3' })
    expect(api!.models.info('kimi', 'k3', { sessionId: home.id })).toBeNull()
    expect(api!.models.info('keyed', 'probe-1', { spaceId: 'default' })).toMatchObject({ id: 'probe-1' })
    expect(api!.models.info('local-x', 'm1', { spaceId: 'default' })).toBeNull()
  })

  it('新建的空间当场有每家服务商,复制空间连钥匙与端点设置一起;删空间后它的服务商、端点与按空间的监听都撤了,别的空间照旧;扩展停用撤掉所有空间的', async () => {
    const disposed: string[] = []
    const watcher = defineExtension({
      manifest: { id: 'watcher', name: '看空间', version: '0', description: '测试用:每个空间一份收尾' },
      async activate(api) { await api.spaces.each((space) => { space.onDispose(() => { disposed.push(space.spaceId) }) }) },
    })
    const w = world = await buildWorld({ http: true, extensions: [probeExtension, openaiCompatibleExtension, watcher] })
    await w.spaces.create({ id: 'work', name: '工作' })
    expect(w.providers.has('work', 'keyed')).toBe(true)
    await w.credentials.of('work').add({ providerId: 'keyed', secret: 'sk-work' })
    await w.settings.patch('openai-compatible', { endpoints: [endpoint('local-x')] }, 'work')
    await waitFor(() => w.providers.has('work', 'local-x'))
    await w.spaces.create({ id: 'copy', name: '抄工作', copyFrom: 'work' })
    expect(w.providers.has('copy', 'local-x')).toBe(true)
    expect(await turn(w, 'copy', 'keyed', 'probe-1')).toEqual({ outcome: 'completed', error: null })
    expect(seenKeys).toEqual(['sk-work'])

    await w.spaces.delete('work')
    expect(w.providers.list('work')).toEqual([])
    expect(disposed).toEqual(['work'])
    await expect(clientOf(w).of(openaiCompatibleContract).queries.endpoints({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect((await clientOf(w).of(openaiCompatibleContract).queries.endpoints({ spaceId: 'copy' })).endpoints.map((card) => card.id)).toEqual(['local-x'])
    expect([w.providers.has('copy', 'keyed'), w.providers.has('copy', 'local-x'), w.providers.has('default', 'keyed')]).toEqual([true, true, true])

    await w.host.deactivate('probe')
    expect([w.providers.has('copy', 'keyed'), w.providers.has('default', 'keyed'), w.providers.has('default', 'plan')]).toEqual([false, false, false])
    expect(w.providers.has('copy', 'local-x')).toBe(true)
  })
})
