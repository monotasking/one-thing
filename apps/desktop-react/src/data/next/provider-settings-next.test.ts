import type { ContractClient } from '@onething/client-next/client-next-client'
import type { CredentialCard, CredentialsContract } from '@onething/contract/credentials'
import type { ModelListContract } from '@onething/contract/model-list'
import type { ModelCard, ModelsContract, ProviderCard } from '@onething/contract/models'
import type { OpenaiCompatibleContract } from '@onething/contract/openai-compatible'
import type { ProviderOptionRow, ProviderOptionsContract } from '@onething/contract/provider-options'
import type { SettingsContract } from '@onething/contract/settings'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextStreamFeed } from './session-task-next'
import { useNotifyStore } from '../../services/notify-store'
import { useNewSessionModels } from './model-defaults-next'
import type { NextSignalListener } from './next-stream'
import { NextProviderSettings, movedCredentials, serviceBalanceOf, serviceCatalogOf, serviceCredentialsOf, serviceTiersOf } from './provider-settings-next'


const card = (id: string, extra: Partial<ProviderCard> = {}): ProviderCard => ({
  id, name: id.toUpperCase(), family: id, balance: false, billing: 'metered', settings: null, capabilities: { tools: true, reasoning: true, imageOutput: false }, enabled: true, ...extra,
})

const model = (providerId: string, id: string, levels: ModelCard['thinking']['levels'] = [], configured: ModelCard['thinking']['configured'] = null): ModelCard => ({
  providerId, id, contextWindow: 0, maxOutputTokens: 1000, pricePerMillionTokens: { input: 1, output: 2 }, tokenizer: null,
  thinking: { levels, default: 'off', configured }, inputs: { image: false, document: false }, tools: true, imageOutput: false, source: 'builtin', estimated: [],
})

describe('换形', () => {
  it('服务商卡 → 接法:订阅那一类看登记了登录流程的那几家;型号的窗口不是正数读作不知道', () => {
    const catalog = serviceCatalogOf({ providers: [card('acme', { balance: true, billing: 'metered', settings: 'acme' }), card('acme-plan', { family: 'acme' })], models: [model('acme', 'm1', ['off', 'high'], 'high')] }, new Set(['acme-plan']))
    expect(catalog.providers).toEqual([
      { id: 'acme', name: 'ACME', family: 'acme', kind: 'apiKey', balance: true, billing: 'metered', settings: 'acme', enabled: true, configured: null, listed: null, baseUrl: null, custom: null, shown: null, modelList: null },
      { id: 'acme-plan', name: 'ACME-PLAN', family: 'acme', kind: 'subscription', balance: false, billing: 'metered', settings: null, enabled: true, configured: null, listed: null, baseUrl: null, custom: null, shown: null, modelList: null },
    ])
    expect([catalog.customEndpoints, catalog.toggles]).toEqual([false, false])
    expect(catalog.models[0]).toMatchObject({ contextWindow: null, maxOutput: 1000, thinking: { levels: ['off', 'high'], fallback: 'off', configured: 'high' } })
  })

  it('另外三样照那几只扩展答的那一行:服务地址、型号表的来处、是不是用户自己加的端点;那只扩展没开就不画那一格;厂商没说、资料表里也没有的读数读作不知道', () => {
    const catalog = serviceCatalogOf(
      { providers: [card('acme'), card('custom-1', { enabled: false }), card('acme-plan', { family: 'acme' })], models: [{ ...model('custom-1', 'm9'), contextWindow: 128_000, estimated: ['contextWindow', 'maxOutputTokens', 'price'] }] },
      new Set(['acme-plan']),
      {
        endpoints: [{ id: 'custom-1', name: '本机', baseUrl: 'http://127.0.0.1:8000/v1', thinkingWire: 'enable_thinking', models: [], problem: null }],
        options: [{ providerId: 'acme', enabled: true, listed: null, baseUrl: { value: 'https://relay.test/v1', fallback: 'https://api.acme.test' }, configured: true, ready: true, models: ['m1'], defaultModel: 'm1' }, { providerId: 'custom-1', enabled: false, listed: null, baseUrl: null, configured: true, ready: false, models: [], defaultModel: null }],
        lists: [{ providerId: 'acme', source: 'vendor', fetchedAt: 9, refreshing: false, problem: null, httpStatus: null }],
      },
    )
    expect(catalog.providers.map((one) => [one.id, one.enabled, one.baseUrl, one.custom, one.modelList?.source ?? null])).toEqual([
      ['acme', true, { value: 'https://relay.test/v1', fallback: 'https://api.acme.test' }, null, 'vendor'],
      ['custom-1', false, null, { baseUrl: 'http://127.0.0.1:8000/v1', thinkingWire: 'enable_thinking' }, null],
      ['acme-plan', true, null, null, null],
    ])
    expect([catalog.customEndpoints, catalog.toggles]).toEqual([true, true])
    expect(catalog.models[0]).toMatchObject({ contextWindow: null, maxOutput: null, price: null })
  })

  it('凭证卡 → 钥匙 / 账号;扩展存的密文不进这一页', () => {
    const cards: CredentialCard[] = [
      { id: 'k1', providerId: 'acme', kind: 'apiKey', label: null, last4: '0001', addedAt: 1, disabled: true },
      { id: 'o1', providerId: 'acme-plan', kind: 'oauth', label: null, account: 'a@b.c', expiresAt: null, needsLogin: true, addedAt: 2, disabled: false },
      { id: 's1', kind: 'secret', owner: 'ext:wechat', name: 'token', addedAt: 3 },
    ]
    expect(serviceCredentialsOf(cards)).toEqual([
      { kind: 'apiKey', id: 'k1', providerId: 'acme', label: null, last4: '0001', disabled: true },
      { kind: 'subscription', id: 'o1', providerId: 'acme-plan', account: 'a@b.c', needsLogin: true, disabled: false },
    ])
  })

  it('凭证卡上后端说的「正在用」与上次出错(原因与时刻)跟着带过来;没说就不带', () => {
    const cards: CredentialCard[] = [
      { id: 'k1', providerId: 'acme', kind: 'apiKey', label: null, last4: '0001', addedAt: 1, disabled: false, inUse: false, failure: { fault: 'quota', at: 5, retryAt: 3_600_005 } },
      { id: 'k2', providerId: 'acme', kind: 'apiKey', label: null, last4: '0002', addedAt: 1, disabled: false, inUse: true },
      { id: 'o1', providerId: 'acme-plan', kind: 'oauth', label: null, account: 'a@b.c', expiresAt: null, needsLogin: false, addedAt: 2, disabled: false, inUse: false, failure: { fault: 'invalid', at: 7, retryAt: null } },
    ]
    expect(serviceCredentialsOf(cards)).toEqual([
      { kind: 'apiKey', id: 'k1', providerId: 'acme', label: null, last4: '0001', disabled: false, inUse: false, failure: { fault: 'quota', at: 5 } },
      { kind: 'apiKey', id: 'k2', providerId: 'acme', label: null, last4: '0002', disabled: false, inUse: true },
      { kind: 'subscription', id: 'o1', providerId: 'acme-plan', account: 'a@b.c', needsLogin: false, disabled: false, inUse: false, failure: { fault: 'invalid', at: 7 } },
    ])
  })

  it('挪到第几位:只在这一家那几条里换位,别家的位置不动;原地、出界、不在里面都答 null', () => {
    const list = serviceCredentialsOf([
      { id: 'a', providerId: 'acme', kind: 'apiKey', label: null, last4: '000a', addedAt: 1, disabled: false },
      { id: 'x', providerId: 'other', kind: 'apiKey', label: null, last4: '000x', addedAt: 1, disabled: false },
      { id: 'b', providerId: 'acme', kind: 'apiKey', label: null, last4: '000b', addedAt: 1, disabled: false },
      { id: 'c', providerId: 'acme', kind: 'apiKey', label: null, last4: '000c', addedAt: 1, disabled: false },
    ])
    expect(movedCredentials(list, 'acme', 'a', 2)?.map((one) => one.id)).toEqual(['b', 'x', 'c', 'a'])
    expect(movedCredentials(list, 'acme', 'c', 1)?.map((one) => one.id)).toEqual(['a', 'x', 'c', 'b'])
    expect([movedCredentials(list, 'acme', 'a', 0), movedCredentials(list, 'acme', 'a', -1), movedCredentials(list, 'acme', 'c', 3), movedCredentials(list, 'acme', 'x', 1)]).toEqual([null, null, null, null])
  })

  it('档位:只画带标题的枚举键,选项名缺了照写值;值缺席取 schema 缺省', () => {
    const schema = {
      properties: {
        endpoint: { type: 'string', enum: ['cn', 'coding'], default: 'cn', title: '钥匙是在哪开的', description: '选错会多扣钱', options: { cn: '国内' } },
        hidden: { type: 'string', enum: ['a', 'b'] },
        flag: { type: 'boolean', title: '不是枚举' },
      },
    }
    expect(serviceTiersOf('acme', schema, {})).toEqual([
      { section: 'acme', key: 'endpoint', title: '钥匙是在哪开的', note: '选错会多扣钱', options: [{ value: 'cn', label: '国内' }, { value: 'coding', label: 'coding' }], value: 'cn' },
    ])
    expect(serviceTiersOf('acme', schema, { endpoint: 'coding' })[0]?.value).toBe('coding')
    expect(serviceTiersOf('acme', {}, {})).toEqual([])
  })

  it('余额:ok 带每种币一行、够不够、几个限额与充值网址;failed 带原因码', () => {
    expect(serviceBalanceOf({ state: 'ok', credentialId: 'k', providerId: 'p', checkedAt: 1, available: false, items: [{ currency: 'CNY', total: '1.5', granted: null, toppedUp: null }], limits: [{ window: 'week', percent: 40, resetsAt: 9 }], topUpUrl: 'https://acme.test/top-up' }))
      .toEqual({ state: 'ok', available: false, items: [{ currency: 'CNY', total: '1.5' }], limits: [{ window: 'week', percent: 40, resetsAt: 9 }], topUpUrl: 'https://acme.test/top-up' })
    expect(serviceBalanceOf({ state: 'failed', credentialId: 'k', providerId: 'p', checkedAt: 1, failure: 'http', httpStatus: 500 }))
      .toEqual({ state: 'failed', failure: 'http', httpStatus: 500, message: '' })
  })
})


function fakeBackend() {
  const pool: CredentialCard[] = [{ id: 'k1', providerId: 'acme', kind: 'apiKey', label: null, last4: '0001', addedAt: 1, disabled: false }]
  const signals = new Map<string, NextSignalListener>()
  const feed: NextStreamFeed = {
    onRecord: () => () => undefined,
    onSignal: (name, listener) => {
      signals.set(name, listener)
      return () => signals.delete(name)
    },
    onReady: () => () => undefined,
  }
  const state = { addError: undefined as string | undefined, tier: 'cn', kimiModels: ['k-general'], shown: ['a', 'b'], defaultModel: 'a', holdShown: undefined as Promise<void> | undefined, shownError: undefined as string | undefined }
  const calls = { add: [] as unknown[], update: [] as unknown[], move: [] as unknown[], login: [] as unknown[], complete: [] as unknown[], patch: [] as unknown[], shown: [] as unknown[], opened: [] as string[] }
  const credentials = {
    queries: {
      list: async () => pool.slice(),
      oauthProviders: async () => ['acme-plan'],
      balance: async () => ({ state: 'ok', credentialId: 'k1', providerId: 'acme', checkedAt: 1, available: true, items: [{ currency: 'CNY', total: '9', granted: null, toppedUp: null }], limits: [], topUpUrl: null }),
    },
    commands: {
      add: async (input: { providerId: string; secret: string }) => {
        calls.add.push(input)
        if (state.addError) throw new Error(state.addError)
        const added: CredentialCard = { id: `k${pool.length + 1}`, providerId: input.providerId, kind: 'apiKey', label: null, last4: input.secret.slice(-4), addedAt: 2, disabled: false }
        pool.push(added)
        return added
      },
      update: async (input: { id: string; secret?: string; label?: string }) => {
        calls.update.push(input)
        const one = pool.find((entry) => entry.id === input.id)
        if (one?.kind === 'apiKey') {
          if (input.secret !== undefined) Object.assign(one, { last4: input.secret.slice(-4), failure: undefined })
          if (input.label !== undefined) Object.assign(one, { label: input.label.trim() || null })
        }
        return { ...one }
      },
      move: async (input: { id: string; index: number }) => {
        calls.move.push(input)
        const from = pool.findIndex((entry) => entry.id === input.id)
        const [one] = pool.splice(from, 1)
        pool.splice(input.index, 0, one!)
        return one
      },
      reveal: async (input: { id: string }) => {
        if (input.id !== 'k1') throw new Error('没有这一把')
        return { secret: 'sk-old-0001' }
      },
      login: async (input: unknown) => {
        calls.login.push(input)
        return { flowId: 'f1', url: 'http://127.0.0.1:9/authorize', expiresAt: 10 }
      },
      loginComplete: async (input: unknown) => {
        calls.complete.push(input)
        pool.push({ id: 'o1', providerId: 'acme-plan', kind: 'oauth', label: null, account: 'a@b.c', expiresAt: null, needsLogin: false, addedAt: 3, disabled: false })
        return { ok: true }
      },
      loginCancel: async () => ({ cancelled: true }),
    },
  } as unknown as ContractClient<CredentialsContract>
  const models = {
    queries: { list: async () => ({ providers: [card('acme', { balance: true }), card('acme-plan', { family: 'acme' }), card('kimi', { settings: 'kimi' })], models: state.kimiModels.map((id) => model('kimi', id)) }) },
    commands: {},
  } as unknown as ContractClient<ModelsContract>
  const settings = {
    queries: { get: async () => ({ id: 'kimi', version: 1, value: { endpoint: state.tier }, error: null, scope: 'space', spaceId: 'default', schema: { properties: { endpoint: { type: 'string', enum: ['cn', 'coding'], title: '钥匙是在哪开的', options: { cn: '国内', coding: '套餐' } } } } }) },
    commands: {
      patch: async (input: { patch: { endpoint: string } }) => {
        calls.patch.push(input)
        state.tier = input.patch.endpoint
        state.kimiModels = ['k-coding']
        return {}
      },
    },
  } as unknown as ContractClient<SettingsContract>
  const rowOf = (): ProviderOptionRow => ({ providerId: 'kimi', enabled: true, listed: null, baseUrl: null, configured: true, ready: true, models: state.shown.slice(), defaultModel: state.defaultModel })
  const options = Promise.resolve({
    queries: { list: async () => ({ providers: [rowOf()] }) },
    commands: {
      setModelShown: async (input: { modelId: string; shown: boolean }) => {
        calls.shown.push(input)
        await state.holdShown
        if (state.shownError) throw new Error(state.shownError)
        state.shown = input.shown ? [...state.shown, input.modelId] : state.shown.filter((id) => id !== input.modelId)
        if (!state.shown.includes(state.defaultModel)) state.defaultModel = state.shown[0]!
        return rowOf()
      },
      setDefaultModel: async (input: { modelId: string }) => {
        state.defaultModel = input.modelId
        if (!state.shown.includes(input.modelId)) state.shown = [...state.shown, input.modelId]
        return rowOf()
      },
    },
  } as unknown as ContractClient<ProviderOptionsContract>)
  const backend = new NextProviderSettings({
    models: async () => models,
    credentials: async () => credentials,
    settings: async () => settings,
    endpoints: () => null,
    options: () => options,
    lists: () => null,
    stream: () => feed,
    openPage: async (url) => {
      calls.opened.push(url)
      return true
    },
    settleRetryMs: 0,
  })
  return { backend, pool, state, calls, signals }
}

describe('NextProviderSettings', () => {
  afterEach(() => {
    useNewSessionModels.setState({ bySpace: {} })
  })

  it('加一把钥匙:写完重读池子;失败时原话在忙态落下之前就记上,下一次写开始时清掉', async () => {
    const { backend, state } = fakeBackend()
    await backend.credentials.get('default').ensure()
    const seen: Array<{ busy: boolean; error: string | undefined }> = []
    backend.keyWrites.subscribe(() => seen.push({ busy: backend.keyWrites.isPending(backend.poolKey('acme')), error: backend.live.getState().poolErrors.acme }))
    state.addError = '钥匙不对'
    await backend.addKey('default', 'acme', ' sk-bad ', '')
    expect(seen.at(-1)).toEqual({ busy: false, error: '钥匙不对' })
    state.addError = undefined
    await backend.addKey('default', 'acme', 'sk-good-0002', '')
    expect(backend.live.getState().poolErrors.acme).toBeUndefined()
    await vi.waitFor(() => expect(backend.credentials.get('default').get().data?.map((one) => one.id)).toEqual(['k1', 'k2']))
  })

  it('换值:只有那一行在忙;答回来的卡当场换上那一行(新尾号、出错记录没了),输入条收起时屏上已经是新值;改备注先就地换字', async () => {
    const { backend, pool, calls } = fakeBackend()
    Object.assign(pool[0]!, { inUse: false, failure: { fault: 'quota', at: 1, retryAt: 2 } })
    await backend.credentials.get('default').ensure()
    expect(backend.credentials.get('default').get().data?.[0]).toMatchObject({ failure: { fault: 'quota' } })
    const writing = backend.updateKey('default', 'acme', 'k1', { secret: ' sk-new-0009 ' })
    expect([backend.keyWrites.isPending(backend.rowKey('k1')), backend.keyWrites.isPending(backend.poolKey('acme'))]).toEqual([true, false])
    expect(await writing).toBe(true)
    expect(calls.update).toEqual([{ id: 'k1', secret: 'sk-new-0009', spaceId: 'default' }])
    const row = backend.credentials.get('default').get().data?.[0]
    expect(row).toMatchObject({ last4: '0009' })
    expect(row).not.toHaveProperty('failure')
    await backend.updateKey('default', 'acme', 'k1', { secret: '   ' })
    expect(calls.update).toHaveLength(1)
    const relabel = backend.updateKey('default', 'acme', 'k1', { label: ' 主力 ' })
    expect(backend.credentials.get('default').get().data?.[0]).toMatchObject({ label: '主力' })
    await relabel
    expect(calls.update.at(-1)).toEqual({ id: 'k1', label: ' 主力 ', spaceId: 'default' })
  })

  it('挪顺序:屏上先就地换好,发给后端的是那一条在这一家里的新位置;没挪动什么都不发', async () => {
    const { backend, pool, calls } = fakeBackend()
    pool.push({ id: 'k2', providerId: 'acme', kind: 'apiKey', label: null, last4: '0002', addedAt: 2, disabled: false })
    await backend.credentials.get('default').ensure()
    const moving = backend.moveKey('default', 'acme', 'k2', 0)
    expect(backend.credentials.get('default').get().data?.map((one) => one.id)).toEqual(['k2', 'k1'])
    expect(backend.keyWrites.isPending(backend.poolKey('acme'))).toBe(true)
    await moving
    expect(calls.move).toEqual([{ id: 'k2', index: 0, spaceId: 'default' }])
    await backend.moveKey('default', 'acme', 'k2', 0)
    expect(calls.move).toHaveLength(1)
    await vi.waitFor(() => expect(backend.credentials.get('default').get().data?.map((one) => one.id)).toEqual(['k2', 'k1']))
  })

  it('credentials.changed(后端自己动了池子:一把出错换到下一把)→ 那个工作区的凭证重读,「正在用」与出错原因跟上', async () => {
    const { backend, pool, signals } = fakeBackend()
    backend.start()
    await backend.credentials.get('default').ensure()
    const watching = backend.credentials.get('default').subscribe(() => undefined)
    Object.assign(pool[0]!, { inUse: false, failure: { fault: 'rate-limited', at: 9, retryAt: 60_009 } })
    signals.get('credentials.changed')?.({ spaceId: 'default', providerId: 'acme' })
    await vi.waitFor(() => expect(backend.credentials.get('default').get().data?.[0]).toMatchObject({ inUse: false, failure: { fault: 'rate-limited', at: 9 } }))
    watching()
  })

  it('看原文:只在问的那一刻向后端要;答不出来答 null 并记下原因', async () => {
    const { backend } = fakeBackend()
    expect(await backend.revealKey('default', 'acme', 'k1')).toBe('sk-old-0001')
    expect(await backend.revealKey('default', 'acme', 'k9')).toBeNull()
    expect(backend.live.getState().poolErrors.acme).toBe('没有这一把')
  })

  it('查余额:在查时上一次的读数还在,答回来换成新的', async () => {
    const { backend } = fakeBackend()
    const reading = { state: 'ok', available: true, items: [{ currency: 'CNY', total: '9' }], limits: [], topUpUrl: null }
    await backend.checkBalance('default', 'k1')
    expect(backend.live.getState().balances.k1).toEqual(reading)
    const again = backend.checkBalance('default', 'k1')
    expect(backend.live.getState()).toMatchObject({ checking: { k1: true }, balances: { k1: reading } })
    await again
    expect(backend.live.getState().checking).toEqual({})
  })

  it('订阅登录:起流 → 交给浏览器 → 浏览器跳不回来时贴回调地址 → 登成了收流、重读池子;信号 failed 把流停在「登录失败」', async () => {
    const { backend, calls, signals } = fakeBackend()
    backend.start()
    await backend.signIn('default', 'acme-plan')
    expect(calls.login).toEqual([{ providerId: 'acme-plan', spaceId: 'default' }])
    expect(calls.opened).toEqual(['http://127.0.0.1:9/authorize'])
    expect(backend.live.getState().flows['acme-plan']).toMatchObject({ kind: 'browser', flowId: 'f1', callbackPaste: true, opened: true, browser: { authUrl: 'http://127.0.0.1:9/authorize' } })
    backend.setSignInText('acme-plan', 'http://127.0.0.1:1455/callback?code=x&state=y')
    await backend.submitSignInText('acme-plan')
    expect(calls.complete).toEqual([{ flowId: 'f1', callbackUrl: 'http://127.0.0.1:1455/callback?code=x&state=y' }])
    expect(backend.live.getState().flows['acme-plan']).toBeUndefined()
    await vi.waitFor(() => expect(backend.credentials.get('default').get().data?.some((one) => one.id === 'o1')).toBe(true))

    await backend.signIn('default', 'acme-plan', 'o1')
    expect(calls.login.at(-1)).toEqual({ providerId: 'acme-plan', credentialId: 'o1', spaceId: 'default' })
    signals.get('credentials.login')?.({ flowId: 'f1', spaceId: 'default', providerId: 'acme-plan', phase: 'failed', error: 'access_denied', credentialId: null })
    expect(backend.live.getState().flows['acme-plan']).toMatchObject({ ended: 'failed', error: 'access_denied' })
    await backend.cancelSignIn('acme-plan')
    expect(backend.live.getState().flows['acme-plan']).toBeUndefined()
  })

  it('档位:写那一节那一格,目录重读到型号真的换了为止', async () => {
    const { backend, calls } = fakeBackend()
    const key = backend.tierKey('default', 'kimi')
    await backend.tiers.get(key).ensure()
    await backend.catalog.get('default').ensure()
    const tier = backend.tiers.get(key).get().data![0]!
    expect(tier).toMatchObject({ key: 'endpoint', value: 'cn', options: [{ value: 'cn', label: '国内' }, { value: 'coding', label: '套餐' }] })
    await backend.setTier('default', tier, 'coding')
    expect(calls.patch).toEqual([{ id: 'kimi', patch: { endpoint: 'coding' }, spaceId: 'default' }])
    await vi.waitFor(() => expect(backend.catalog.get('default').get().data?.models.map((one) => one.id)).toEqual(['k-coding']))
  })

  it('去勾当场生效;写还没回来时重读目录,勾不弹回去;没存上就回到后端那一份并说一句', async () => {
    const { backend, state, calls } = fakeBackend()
    const shown = () => backend.catalog.get('default').get().data?.providers.find((one) => one.id === 'kimi')?.shown
    await backend.catalog.get('default').ensure()
    let release!: () => void
    state.holdShown = new Promise<void>((resolve) => (release = resolve))
    const writing = backend.setModelShown('default', 'kimi', 'a', false)
    expect(shown()).toEqual({ models: ['b'], defaultModel: 'b' })
    await backend.catalog.get('default').refetch()
    expect(shown()).toEqual({ models: ['b'], defaultModel: 'b' })
    release()
    await writing
    expect(calls.shown).toEqual([{ providerId: 'kimi', modelId: 'a', spaceId: 'default', shown: false }])
    state.shownError = '坏了'
    await backend.setModelShown('default', 'kimi', 'a', true)
    await vi.waitFor(() => expect(shown()).toEqual({ models: ['b'], defaultModel: 'b' }))
    expect(useNotifyStore.getState().items.at(-1)).toMatchObject({ level: 'warn', body: '坏了' })
  })

  it('新会话跟着默认走:还没选过,或选的就是这一家,设默认就换过去;选的是别家就不动;去掉新会话正用的那一型,换成这一家的默认', async () => {
    const { backend } = fakeBackend()
    const chosen = () => useNewSessionModels.getState().bySpace.default
    await backend.setDefaultModel('default', 'kimi', 'b')
    expect(chosen()).toEqual({ providerId: 'kimi', modelId: 'b' })
    await backend.setModelShown('default', 'kimi', 'b', false)
    expect(chosen()).toEqual({ providerId: 'kimi', modelId: 'a' })
    useNewSessionModels.getState().remember('default', { providerId: 'acme', modelId: 'm1' })
    await backend.setDefaultModel('default', 'kimi', 'b')
    expect(chosen()).toEqual({ providerId: 'acme', modelId: 'm1' })
  })
})

describe('NextProviderSettings 这一家的几口写', () => {
  function fakeServices() {
    const calls: string[] = []
    const providers = [card('acme'), card('acme-plan', { family: 'acme' }), card('custom-1')]
    const pool: CredentialCard[] = [
      { id: 'k1', providerId: 'custom-1', kind: 'apiKey', label: null, last4: '0001', addedAt: 1, disabled: false },
      { id: 'k2', providerId: 'acme', kind: 'apiKey', label: null, last4: '0002', addedAt: 1, disabled: false },
    ]
    const enabled = new Map<string, boolean>()
    const gate: { enabled?: Promise<void> } = {}
    const credentials = {
      queries: { list: async () => pool.slice(), oauthProviders: async () => ['acme-plan'] },
      commands: {
        add: async (input: { providerId: string; secret: string }) => {
          calls.push(`credentials.add ${input.providerId} ${input.secret}`)
          return { id: 'k9', providerId: input.providerId, kind: 'apiKey', label: null, last4: input.secret.slice(-4), addedAt: 2, disabled: false }
        },
        remove: async (input: { id: string }) => {
          calls.push(`credentials.remove ${input.id}`)
          return { removed: true }
        },
      },
    } as unknown as ContractClient<CredentialsContract>
    const models = { queries: { list: async () => ({ providers: providers.map((one) => ({ ...one, enabled: enabled.get(one.id) ?? true })), models: [] }) }, commands: {} } as unknown as ContractClient<ModelsContract>
    const options = {
      queries: { list: async () => ({ providers: providers.map((one) => ({ providerId: one.id, enabled: enabled.get(one.id) ?? true, baseUrl: null })) }) },
      commands: {
        setEnabled: async (input: { providerId: string; enabled: boolean }) => {
          await gate.enabled
          calls.push(`setEnabled ${input.providerId} ${input.enabled}`)
          enabled.set(input.providerId, input.enabled)
          return { providerId: input.providerId, enabled: input.enabled, baseUrl: null }
        },
        setListed: async (input: { providerId: string; listed: boolean }) => {
          calls.push(`setListed ${input.providerId} ${input.listed}`)
          return { providerId: input.providerId, enabled: input.listed, baseUrl: null }
        },
        setBaseUrl: async (input: { providerId: string; baseUrl: string | null }) => {
          calls.push(`setBaseUrl ${input.providerId} ${input.baseUrl}`)
          if (input.baseUrl === 'ftp://x') throw Object.assign(new Error('服务地址要是 http 或 https 网址'), { code: 'BASE_URL_INVALID' })
          return { providerId: input.providerId, enabled: true, baseUrl: { value: input.baseUrl, fallback: 'https://api.acme.test' } }
        },
      },
    } as unknown as ContractClient<ProviderOptionsContract>
    const lists = {
      queries: { status: async () => ({ providers: [] }) },
      commands: { refresh: async (input: { providerId?: string }) => { calls.push(`refresh ${input.providerId}`); return { providers: [] } }, recheck: async (input: { providerId?: string }) => { calls.push(`recheck ${input.providerId}`); throw new Error('连不上') } },
    } as unknown as ContractClient<ModelListContract>
    const endpoints = {
      queries: { endpoints: async () => ({ endpoints: [{ id: 'custom-1', name: '本机', baseUrl: 'http://127.0.0.1:8000/v1', thinkingWire: 'none', models: [], problem: null }] }) },
      commands: {
        add: async (input: { name: string; baseUrl: string; thinkingWire?: string }) => {
          calls.push(`endpoint.add ${input.name} ${input.baseUrl} ${input.thinkingWire}`)
          return { id: 'custom-2', name: input.name, baseUrl: input.baseUrl, thinkingWire: input.thinkingWire ?? 'none', models: [], problem: null }
        },
        update: async (input: { id: string; name: string; baseUrl: string; thinkingWire?: string }) => {
          calls.push(`endpoint.update ${input.id} ${input.name} ${input.baseUrl} ${input.thinkingWire}`)
          return { id: input.id, name: input.name, baseUrl: input.baseUrl, thinkingWire: input.thinkingWire ?? 'none', models: [], problem: null }
        },
        remove: async (input: { id: string }) => {
          calls.push(`endpoint.remove ${input.id}`)
          return { id: input.id }
        },
      },
    } as unknown as ContractClient<OpenaiCompatibleContract>
    const feed: NextStreamFeed = { onRecord: () => () => undefined, onSignal: () => () => undefined, onReady: () => () => undefined }
    const backend = new NextProviderSettings({
      models: async () => models, credentials: async () => credentials, settings: async () => ({}) as unknown as ContractClient<SettingsContract>,
      endpoints: () => Promise.resolve(endpoints), options: () => Promise.resolve(options), lists: () => Promise.resolve(lists),
      stream: () => feed, openPage: async () => true, settleRetryMs: 0,
    })
    return { backend, calls, gate }
  }

  it('启用停用一家:几种接法一起写,先在屏上就地翻过去;服务地址不合格答 invalid、合格答 saved;刷新型号表走 modelList.refresh', async () => {
    const { backend, calls } = fakeServices()
    await backend.catalog.get('default').ensure()
    const pending = backend.setFamilyEnabled('default', 'acme', ['acme', 'acme-plan'], false)
    expect(backend.catalog.get('default').get().data?.providers.filter((one) => one.family === 'acme').map((one) => one.enabled)).toEqual([false, false])
    await pending
    expect(calls).toEqual(['setEnabled acme false', 'setEnabled acme-plan false'])
    expect(await backend.setBaseUrl('default', 'acme', ' ftp://x ')).toBe('invalid')
    expect(await backend.setBaseUrl('default', 'acme', 'https://relay.test/v1')).toBe('saved')
    expect(await backend.setBaseUrl('default', 'acme', '   ')).toBe('saved')
    await backend.refreshModels('default', 'acme')
    await backend.recheckModels('default', 'acme')
    expect(calls.slice(2)).toEqual(['setBaseUrl acme ftp://x', 'setBaseUrl acme https://relay.test/v1', 'setBaseUrl acme null', 'refresh acme', 'recheck acme'])
    expect(backend.catalog.get('default').get().data?.providers.find((one) => one.id === 'custom-1')?.custom).toEqual({ baseUrl: 'http://127.0.0.1:8000/v1', thinkingWire: 'none' })
  })

  it('移除一家:几种接法一起收起、当场停用,钥匙一把不删;删钥匙之前先记住这一家添加过,没钥匙了也留在列表里', async () => {
    const { backend, calls } = fakeServices()
    await backend.catalog.get('default').ensure()
    await backend.credentials.get('default').ensure()
    const acme = () => backend.catalog.get('default').get().data?.providers.filter((one) => one.family === 'acme').map((one) => [one.enabled, one.listed])
    await backend.removeCredential('default', 'acme', 'k2')
    expect(calls).toEqual(['setListed acme true', 'credentials.remove k2'])
    const pending = backend.removeFamily('default', 'acme', ['acme', 'acme-plan'])
    expect(acme()).toEqual([[false, false], [false, false]])
    await backend.catalog.get('default').refetch()
    await pending
    expect(calls.slice(2)).toEqual(['setListed acme false', 'setListed acme-plan false'])
  })

  it('写还没回来时重读到旧的一份:加的那一行不闪掉', async () => {
    const { backend, gate } = fakeServices()
    await backend.catalog.get('default').ensure()
    let release!: () => void
    gate.enabled = new Promise<void>((resolve) => (release = resolve))
    const acme = () => backend.catalog.get('default').get().data?.providers.find((one) => one.id === 'acme')
    const pending = backend.setFamilyEnabled('default', 'acme', ['acme'], true)
    await backend.catalog.get('default').refetch()
    expect(acme()).toMatchObject({ enabled: true, listed: true })
    release()
    await pending
  })

  it('自定义端点:加 = 先建端点(带思考怎么开)、再把钥匙放进它的池子,答新 id;改名改地址改思考写法一发(不给思考写法就不改它);删 = 先删它的钥匙、再删端点', async () => {
    const { backend, calls } = fakeServices()
    expect(await backend.addEndpoint('default', { name: ' 中转 ', baseUrl: ' https://relay.test/v1 ', apiKey: ' sk-relay ', thinkingWire: 'thinking_type' })).toBe('custom-2')
    expect(await backend.updateEndpoint('default', 'custom-1', { name: '本机 vLLM', baseUrl: 'http://127.0.0.1:9000/v1', thinkingWire: 'chat_template_kwargs' })).toBe(true)
    expect(await backend.updateEndpoint('default', 'custom-1', { name: '本机 vLLM', baseUrl: 'http://127.0.0.1:9000/v1' })).toBe(true)
    await backend.removeEndpoint('default', 'custom-1')
    expect(calls).toEqual([
      'endpoint.add 中转 https://relay.test/v1 thinking_type', 'credentials.add custom-2 sk-relay',
      'endpoint.update custom-1 本机 vLLM http://127.0.0.1:9000/v1 chat_template_kwargs',
      'endpoint.update custom-1 本机 vLLM http://127.0.0.1:9000/v1 undefined',
      'credentials.remove k1', 'endpoint.remove custom-1',
    ])
  })
})
