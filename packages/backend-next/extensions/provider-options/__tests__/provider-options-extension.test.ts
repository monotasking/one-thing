import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { modelsContract } from '@onething/contract/models'
import { providerOptionsContract } from '@onething/contract/provider-options'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { DEEPSEEK_API_KEY_ENV, deepseekExtension } from '../../deepseek/deepseek-extension.js'
import { FAKE_OAUTH_ISSUER_ENV, fakeOAuthExtension } from '../../fake-oauth/fake-oauth-extension.js'
import { ollamaExtension } from '../../ollama/ollama-extension.js'
import { providerOptionsExtension } from '../provider-options-extension.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
  vi.unstubAllEnvs()
})

async function until<T>(label: string, read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等不到:${label}`)
}

const clientsOf = (w: World) => {
  const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
  return { options: client.of(providerOptionsContract), models: client.of(modelsContract) }
}

describe('provider-options 扩展:服务地址', () => {
  it('填了地址这一家就用新地址重建(官方地址照旧说得出);null 回到官方地址、设置里那一格删掉;不是 http(s) 网址答 BASE_URL_INVALID 不落盘;不按钥匙登记的(假服务商)答 BASE_URL_FIXED;没登记的答 PROVIDER_NOT_FOUND', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension] })
    const { options } = clientsOf(w)
    const row = async () => (await options.queries.list({})).providers.find((one) => one.providerId === 'deepseek')
    expect(await row()).toMatchObject({ providerId: 'deepseek', enabled: false, configured: false, baseUrl: { value: null, fallback: 'https://api.deepseek.com' } })
    expect((await options.queries.list({})).providers.find((one) => one.providerId === 'fake')).toMatchObject({ providerId: 'fake', enabled: true, baseUrl: null })
    expect(await options.commands.setBaseUrl({ providerId: 'deepseek', baseUrl: ' https://relay.test/v1/ ' })).toMatchObject({ providerId: 'deepseek', enabled: false, baseUrl: { value: 'https://relay.test/v1', fallback: 'https://api.deepseek.com' } })
    await until('换成中转站地址', () => (w.providers.lookup('default', 'deepseek')?.endpoint?.current === 'https://relay.test/v1' ? true : undefined))
    expect(w.providers.lookup('default', 'deepseek')?.endpoint).toEqual({ official: 'https://api.deepseek.com', current: 'https://relay.test/v1' })
    expect(w.settings.get('provider-options', 'default')).toEqual({ providers: { deepseek: { baseUrl: 'https://relay.test/v1' } } })
    await expect(options.commands.setBaseUrl({ providerId: 'deepseek', baseUrl: 'ftp://relay.test/v1' })).rejects.toMatchObject({ code: 'BASE_URL_INVALID' })
    await expect(options.commands.setBaseUrl({ providerId: 'deepseek', baseUrl: 'not a url' })).rejects.toMatchObject({ code: 'BASE_URL_INVALID' })
    await expect(options.commands.setBaseUrl({ providerId: 'fake', baseUrl: 'https://relay.test/v1' })).rejects.toMatchObject({ code: 'BASE_URL_FIXED' })
    await expect(options.commands.setBaseUrl({ providerId: 'ghost', baseUrl: 'https://relay.test/v1' })).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
    expect(w.settings.get('provider-options', 'default')).toEqual({ providers: { deepseek: { baseUrl: 'https://relay.test/v1' } } })
    expect((await options.commands.setBaseUrl({ providerId: 'deepseek', baseUrl: null })).baseUrl).toEqual({ value: null, fallback: 'https://api.deepseek.com' })
    await until('回到官方地址', () => (w.providers.lookup('default', 'deepseek')?.endpoint?.current === 'https://api.deepseek.com' ? true : undefined))
    expect(w.settings.get('provider-options', 'default')).toEqual({ providers: {} })
  })

  it('地址按空间记:work 里填的不影响 default;重起之后各家第一次建实例就带上填的地址', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension] })
    await w.spaces.create({ id: 'work', name: '工作' })
    await clientsOf(w).options.commands.setBaseUrl({ providerId: 'deepseek', baseUrl: 'https://work-relay.test/v1', spaceId: 'work' })
    await until('work 换了地址', () => (w.providers.lookup('work', 'deepseek')?.endpoint?.current === 'https://work-relay.test/v1' ? true : undefined))
    expect(w.providers.lookup('default', 'deepseek')?.endpoint?.current).toBe('https://api.deepseek.com')
    const reopened = world = await w.reopen()
    expect(reopened.providers.lookup('work', 'deepseek')?.endpoint?.current).toBe('https://work-relay.test/v1')
  })
})

describe('provider-options 扩展:停用一家按空间分', () => {
  it('在 work 里停用假服务商:work 的 models.list 不列它(includeDisabled 才列、enabled 为 false),default 照旧;work 里用它的会话这一轮收场 failed、错误名 ProviderDisabledError、一次请求都没发;换模型选不到它;再启用就回来', async () => {
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension] })
    const { options, models } = clientsOf(w)
    await w.spaces.create({ id: 'work', name: '工作' })
    const session = await w.sessions.create({ spaceId: 'work', settings: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    expect(await options.commands.setEnabled({ providerId: 'fake', enabled: false, spaceId: 'work' })).toMatchObject({ providerId: 'fake', enabled: false, baseUrl: null, ready: false })
    expect((await models.queries.list({ spaceId: 'work' })).providers.map((card) => card.id)).toEqual([])
    expect((await models.queries.list({ spaceId: 'work', includeDisabled: true })).providers.map((card) => [card.id, card.enabled])).toEqual([['fake', false]])
    expect((await models.queries.list({})).providers.map((card) => [card.id, card.enabled])).toEqual([['fake', true]])
    expect(w.settings.get('provider-options', 'work')).toEqual({ providers: { fake: { enabled: false, listed: true } } })
    const sent = w.fake.requests.length
    await session.send({ text: '还在吗' })
    await session.idle()
    expect((await w.sessions.readLedger(session.id)).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'failed', error: { name: 'ProviderDisabledError', message: expect.stringContaining('在这个工作区停用了') } } })
    expect(w.fake.requests.length).toBe(sent)
    await expect(session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' } } })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    await options.commands.setEnabled({ providerId: 'fake', enabled: true, spaceId: 'work' })
    expect((await models.queries.list({ spaceId: 'work' })).providers.map((card) => card.id)).toEqual(['fake'])
    expect(w.settings.get('provider-options', 'work')).toEqual({ providers: { fake: { listed: true } } })
    await expect(options.commands.setEnabled({ providerId: 'ghost', enabled: false })).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
    await expect(options.queries.list({ spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
  })
})

describe('provider-options 扩展:没拨过开关时,配好了的才开', () => {
  const stateOf = async (w: World, providerId: string, spaceId = 'default') => {
    const row = (await clientsOf(w).options.queries.list({ spaceId })).providers.find((one) => one.providerId === providerId)
    return row === undefined ? undefined : { enabled: row.enabled, configured: row.configured, ready: row.ready }
  }

  it('没钥匙的关着、不进 models.list;加了钥匙自己开,删了又关;明确关掉的加了钥匙也不自己开', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension] })
    const { options, models } = clientsOf(w)
    expect(await stateOf(w, 'deepseek')).toEqual({ enabled: false, configured: false, ready: false })
    expect((await models.queries.list({})).providers.map((card) => card.id)).toEqual(['fake'])
    const added = await w.credentials.of('default').add({ providerId: 'deepseek', secret: 'sk-one' })
    await until('加了钥匙就开', async () => ((await stateOf(w, 'deepseek'))?.ready === true ? true : undefined))
    expect(await stateOf(w, 'deepseek')).toEqual({ enabled: true, configured: true, ready: true })
    await w.credentials.of('default').remove(added.id)
    await until('删了就关', async () => ((await stateOf(w, 'deepseek'))?.enabled === false ? true : undefined))
    await options.commands.setEnabled({ providerId: 'deepseek', enabled: false })
    await w.credentials.of('default').add({ providerId: 'deepseek', secret: 'sk-two' })
    await until('钥匙到了', async () => ((await stateOf(w, 'deepseek'))?.configured === true ? true : undefined))
    expect(await stateOf(w, 'deepseek')).toEqual({ enabled: false, configured: true, ready: false })
  })

  it('环境变量里有钥匙:只在 default 开着、能用', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, 'sk-env')
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension] })
    await w.spaces.create({ id: 'work', name: '工作' })
    expect(await stateOf(w, 'deepseek')).toEqual({ enabled: true, configured: true, ready: true })
    expect(await stateOf(w, 'deepseek', 'work')).toEqual({ enabled: false, configured: false, ready: false })
  })

  it('不用钥匙的(Ollama)缺省关着,用户打开才算配过;再关掉就回到没配过', async () => {
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, ollamaExtension] })
    const { options } = clientsOf(w)
    expect(await stateOf(w, 'ollama')).toMatchObject({ enabled: false, configured: false })
    expect(await options.commands.setEnabled({ providerId: 'ollama', enabled: true })).toMatchObject({ enabled: true, configured: true })
    expect(w.settings.get('provider-options', 'default')).toEqual({ providers: { ollama: { enabled: true, listed: true } } })
    expect(await options.commands.setEnabled({ providerId: 'ollama', enabled: false })).toMatchObject({ enabled: false, configured: false })
  })

  it('添加过的关掉、没钥匙都还在列表里;移除只是收起来并停用,钥匙与勾过的模型留着,再打开就原样回来', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, deepseekExtension] })
    const { options } = clientsOf(w)
    const row = async () => (await options.queries.list({})).providers.find((one) => one.providerId === 'deepseek')
    expect(await row()).toMatchObject({ listed: null, enabled: false })
    expect(await options.commands.setEnabled({ providerId: 'deepseek', enabled: true })).toMatchObject({ listed: true, enabled: true, configured: false })
    expect(await options.commands.setEnabled({ providerId: 'deepseek', enabled: false })).toMatchObject({ listed: true, enabled: false })
    const key = await w.credentials.of('default').add({ providerId: 'deepseek', secret: 'sk-stay' })
    await until('钥匙到了', async () => ((await row())?.configured === true ? true : undefined))
    await options.commands.setEnabled({ providerId: 'deepseek', enabled: true })
    await options.commands.setDefaultModel({ providerId: 'deepseek', modelId: 'deepseek-v4-pro' })
    expect(await options.commands.setListed({ providerId: 'deepseek', listed: false })).toMatchObject({ listed: false, enabled: false, configured: true })
    expect((await w.credentials.of('default').list()).map((one) => one.id)).toContain(key.id)
    expect(await options.commands.setEnabled({ providerId: 'deepseek', enabled: false })).toMatchObject({ listed: false })
    expect(await options.commands.setEnabled({ providerId: 'deepseek', enabled: true })).toMatchObject({ listed: true, enabled: true, ready: true, defaultModel: 'deepseek-v4-pro' })
    await expect(options.commands.setListed({ providerId: 'ghost', listed: false })).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
  })

  it('订阅登录的没登录就关着', async () => {
    vi.stubEnv(FAKE_OAUTH_ISSUER_ENV, 'http://127.0.0.1:9')
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension, fakeOAuthExtension] })
    expect(await stateOf(w, 'fake-oauth')).toEqual({ enabled: false, configured: false, ready: false })
  })
})

describe('provider-options 扩展:露面的模型与每家的默认模型', () => {
  it('没动过:模型少就全勾、默认是资料表第一个;去掉默认那个 → 默认换成剩下的;最后一个去不掉(LAST_MODEL);设默认顺带勾上;目录里没有的答 MODEL_NOT_FOUND;models.list 与换模型不受影响', async () => {
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension] })
    const { options, models } = clientsOf(w)
    const row = async (spaceId?: string) => (await options.queries.list({ ...(spaceId === undefined ? {} : { spaceId }) })).providers.find((one) => one.providerId === 'fake')
    expect(await row()).toMatchObject({ ready: true, models: ['fake-1', 'fake-counted'], defaultModel: 'fake-1' })
    expect(await options.commands.setModelShown({ providerId: 'fake', modelId: 'fake-1', shown: false })).toMatchObject({ models: ['fake-counted'], defaultModel: 'fake-counted' })
    await expect(options.commands.setModelShown({ providerId: 'fake', modelId: 'fake-counted', shown: false })).rejects.toMatchObject({ code: 'LAST_MODEL' })
    await expect(options.commands.setModelShown({ providerId: 'fake', modelId: 'gone', shown: true })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    await expect(options.commands.setDefaultModel({ providerId: 'fake', modelId: 'gone' })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    expect((await models.queries.list({})).models.map((card) => card.id)).toEqual(['fake-1', 'fake-counted'])
    const session = await w.sessions.create({ spaceId: 'default', settings: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    expect((await session.task()).settings).toMatchObject({ modelId: 'fake-1' })
    expect(await options.commands.setDefaultModel({ providerId: 'fake', modelId: 'fake-1' })).toMatchObject({ models: ['fake-1', 'fake-counted'], defaultModel: 'fake-1' })
  })

  it('按空间记;重起之后还在;两个去勾同时发,都算数', async () => {
    const w = world = await buildWorld({ http: true, extensions: [providerOptionsExtension] })
    await w.spaces.create({ id: 'work', name: '工作' })
    const { options } = clientsOf(w)
    await options.commands.setDefaultModel({ providerId: 'fake', modelId: 'fake-counted', spaceId: 'work' })
    const answers = await Promise.allSettled(['fake-1', 'fake-counted'].map((modelId) => options.commands.setModelShown({ providerId: 'fake', modelId, shown: false, spaceId: 'work' })))
    expect(answers.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected'])
    const reopened = world = await w.reopen()
    const rows = async (spaceId: string) => (await clientsOf(reopened).options.queries.list({ spaceId })).providers.find((one) => one.providerId === 'fake')
    expect((await rows('work'))?.models).toHaveLength(1)
    expect((await rows('default'))?.models).toEqual(['fake-1', 'fake-counted'])
  })
})
