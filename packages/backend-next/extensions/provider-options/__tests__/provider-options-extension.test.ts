import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { modelsContract } from '@onething/contract/models'
import { providerOptionsContract } from '@onething/contract/provider-options'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { DEEPSEEK_API_KEY_ENV, deepseekExtension } from '../../deepseek/deepseek-extension.js'
import { providerOptionsExtension } from '../provider-options-extension.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
  vi.unstubAllEnvs()
})

async function until<T>(label: string, read: () => T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const value = read()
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
    expect(await row()).toEqual({ providerId: 'deepseek', enabled: true, baseUrl: { value: null, fallback: 'https://api.deepseek.com' } })
    expect((await options.queries.list({})).providers.find((one) => one.providerId === 'fake')).toEqual({ providerId: 'fake', enabled: true, baseUrl: null })
    expect(await options.commands.setBaseUrl({ providerId: 'deepseek', baseUrl: ' https://relay.test/v1/ ' })).toEqual({ providerId: 'deepseek', enabled: true, baseUrl: { value: 'https://relay.test/v1', fallback: 'https://api.deepseek.com' } })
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
    expect(await options.commands.setEnabled({ providerId: 'fake', enabled: false, spaceId: 'work' })).toEqual({ providerId: 'fake', enabled: false, baseUrl: null })
    expect((await models.queries.list({ spaceId: 'work' })).providers.map((card) => card.id)).toEqual([])
    expect((await models.queries.list({ spaceId: 'work', includeDisabled: true })).providers.map((card) => [card.id, card.enabled])).toEqual([['fake', false]])
    expect((await models.queries.list({})).providers.map((card) => [card.id, card.enabled])).toEqual([['fake', true]])
    expect(w.settings.get('provider-options', 'work')).toEqual({ providers: { fake: { enabled: false } } })
    const sent = w.fake.requests.length
    await session.send({ text: '还在吗' })
    await session.idle()
    expect((await w.sessions.readLedger(session.id)).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'failed', error: { name: 'ProviderDisabledError', message: expect.stringContaining('在这个工作区停用了') } } })
    expect(w.fake.requests.length).toBe(sent)
    await expect(session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' } } })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    await options.commands.setEnabled({ providerId: 'fake', enabled: true, spaceId: 'work' })
    expect((await models.queries.list({ spaceId: 'work' })).providers.map((card) => card.id)).toEqual(['fake'])
    expect(w.settings.get('provider-options', 'work')).toEqual({ providers: {} })
    await expect(options.commands.setEnabled({ providerId: 'ghost', enabled: false })).rejects.toMatchObject({ code: 'PROVIDER_NOT_FOUND' })
    await expect(options.queries.list({ spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
  })
})
