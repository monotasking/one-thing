import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { Client, Transport } from '@onething/client-next/client-next'
import { modelsContract } from '@onething/contract/models'
import { defineExtension } from '@onething/backend-next/extension'
import { OpenAIChatProvider, type ModelInfo } from '@onething/backend-next/provider'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const MODEL: ModelInfo = { id: 'm1', contextWindow: 1_000, maxOutputTokens: 100, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: [], default: 'off' }, inputs: { image: false, document: false } }

class NamedProvider extends OpenAIChatProvider {
  constructor(readonly id: string) {
    super({ baseUrl: 'https://named.invalid/v1', apiKey: 'k', maxRetries: 0 })
  }

  catalog(): readonly ModelInfo[] {
    return [MODEL]
  }
}

const memberExtension = defineExtension({
  manifest: { id: 'house-plan', name: '房子订阅', family: 'house', version: '0', description: '测试用:登记一家归 house 那一家的服务商,带一节设置', settings: { version: 1, scope: 'space', schema: z.object({ tier: z.enum(['a', 'b']).default('a') }) } },
  activate(api) {
    api.providers.register(new NamedProvider('house-plan'))
  },
})

const keyedExtension = defineExtension({
  manifest: { id: 'house', name: '房子', version: '0', description: '测试用:按钥匙登记两家,一家带查余额、一家自报名字' },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'house', create: () => new NamedProvider('house'), balance: { request: () => ({ url: 'https://named.invalid/balance', headers: {} }), read: () => null } })
    await api.spaces.each(async (space) => {
      await space.providers.registerWithApiKey({ providerId: 'house-annex', name: '偏房', create: () => new NamedProvider('house-annex') })
    })
  },
})

describe('models.list 的服务商卡', () => {
  it('名字取登记它的扩展的名字(登记时自报的优先);family 取清单声明,没声明是自己的 id;balance 说这家登记没登记查余额;settings 是那只扩展的设置节', async () => {
    const w = world = await buildWorld({ http: true, extensions: [memberExtension, keyedExtension] })
    const api = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(modelsContract)
    const cards = (await api.queries.list({})).providers
    const card = (id: string) => {
      const found = cards.find((one) => one.id === id)
      return found === undefined ? undefined : { name: found.name, family: found.family, balance: found.balance, settings: found.settings }
    }
    expect(card('house-plan')).toEqual({ name: '房子订阅', family: 'house', balance: false, settings: 'house-plan' })
    expect(card('house')).toEqual({ name: '房子', family: 'house', balance: true, settings: null })
    expect(card('house-annex')).toEqual({ name: '偏房', family: 'house-annex', balance: false, settings: null })
    expect(card('fake')).toMatchObject({ family: 'fake', balance: false, settings: null })
  })

  it('停用了的服务商缺省不列、includeDisabled 才列,卡片 enabled 说明;判据是核心交给登记表的那一格(今天由 provider-options 扩展供)', async () => {
    const switches = { houseOn: false }
    const optionsExtension = defineExtension({
      manifest: { id: 'house-options', name: '房子的开关', version: '0', description: '测试用:供服务商选项,house 那一家看 switches.houseOn' },
      activate(api) {
        api.providers.useOptions({ enabled: (_spaceId, providerId) => providerId !== 'house' || switches.houseOn, baseUrl: () => null })
      },
    })
    const w = world = await buildWorld({ http: true, extensions: [optionsExtension, memberExtension, keyedExtension] })
    const api = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(modelsContract)
    expect((await api.queries.list({})).providers.map((one) => one.id)).not.toContain('house')
    expect((await api.queries.list({ includeDisabled: true })).providers.find((one) => one.id === 'house')?.enabled).toBe(false)
    expect(() => w.providers.get('default', 'house')).toThrow(expect.objectContaining({ name: 'ProviderDisabledError', message: expect.stringContaining('「房子」在这个工作区停用了') }))
    expect(w.providers.lookup('default', 'house')?.id).toBe('house')
    switches.houseOn = true
    expect((await api.queries.list({})).providers.find((one) => one.id === 'house')?.enabled).toBe(true)
  })
})
