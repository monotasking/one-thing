import type { ContractClient } from '@onething/client-next/client-next-client'
import type { CredentialCard, CredentialsContract } from '@onething/contract/credentials'
import type { ModelCard, ModelsContract, ProviderCard } from '@onething/contract/models'
import type { SettingsContract } from '@onething/contract/settings'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextStreamFeed } from './environment-next'
import { useNewSessionModels } from './model-defaults-next'
import type { NextSignalListener } from './next-stream'
import { NextProviderSettings, serviceBalanceOf, serviceCatalogOf, serviceCredentialsOf, serviceTiersOf } from './provider-settings-next'

/** 模型服务页接新后端(S4-c):新词汇换成壳的形状、钥匙池的写、订阅登录流、档位、新会话那一格。 */

const card = (id: string, extra: Partial<ProviderCard> = {}): ProviderCard => ({
  id, name: id.toUpperCase(), family: id, balance: false, settings: null, capabilities: { tools: true, reasoning: true, imageOutput: false }, ...extra,
})

const model = (providerId: string, id: string, levels: ModelCard['thinking']['levels'] = [], configured: ModelCard['thinking']['configured'] = null): ModelCard => ({
  providerId, id, contextWindow: 0, maxOutputTokens: 1000, pricePerMillionTokens: { input: 1, output: 2 }, tokenizer: null,
  thinking: { levels, default: 'off', configured }, inputs: { image: false, document: false }, source: 'builtin',
})

describe('换形', () => {
  it('服务商卡 → 接法:订阅那一类看登记了登录流程的那几家;型号的窗口不是正数读作不知道', () => {
    const catalog = serviceCatalogOf({ providers: [card('acme', { balance: true, settings: 'acme' }), card('acme-plan', { family: 'acme' })], models: [model('acme', 'm1', ['off', 'high'], 'high')] }, new Set(['acme-plan']))
    expect(catalog.providers).toEqual([
      { id: 'acme', name: 'ACME', family: 'acme', kind: 'apiKey', balance: true, settings: 'acme' },
      { id: 'acme-plan', name: 'ACME-PLAN', family: 'acme', kind: 'subscription', balance: false, settings: null },
    ])
    expect(catalog.models[0]).toMatchObject({ contextWindow: null, maxOutput: 1000, thinking: { levels: ['off', 'high'], fallback: 'off', configured: 'high' } })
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

  it('余额:ok 带每种币一行与够不够;failed 带原因码', () => {
    expect(serviceBalanceOf({ state: 'ok', credentialId: 'k', providerId: 'p', checkedAt: 1, available: false, items: [{ currency: 'CNY', total: '1.5', granted: null, toppedUp: null }] }))
      .toEqual({ state: 'ok', available: false, items: [{ currency: 'CNY', total: '1.5' }] })
    expect(serviceBalanceOf({ state: 'failed', credentialId: 'k', providerId: 'p', checkedAt: 1, failure: 'http', httpStatus: 500 }))
      .toEqual({ state: 'failed', failure: 'http', httpStatus: 500, message: '' })
  })
})

/* ── 实现(假的契约调用 + 假的流)────────────────────────────────────────── */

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
  const state = { addError: undefined as string | undefined, tier: 'cn', kimiModels: ['k-general'] }
  const calls = { add: [] as unknown[], login: [] as unknown[], complete: [] as unknown[], patch: [] as unknown[], opened: [] as string[] }
  const credentials = {
    queries: {
      list: async () => pool.slice(),
      oauthProviders: async () => ['acme-plan'],
      balance: async () => ({ state: 'ok', credentialId: 'k1', providerId: 'acme', checkedAt: 1, available: true, items: [{ currency: 'CNY', total: '9', granted: null, toppedUp: null }] }),
    },
    commands: {
      add: async (input: { providerId: string; secret: string }) => {
        calls.add.push(input)
        if (state.addError) throw new Error(state.addError)
        const added: CredentialCard = { id: `k${pool.length + 1}`, providerId: input.providerId, kind: 'apiKey', label: null, last4: input.secret.slice(-4), addedAt: 2, disabled: false }
        pool.push(added)
        return added
      },
      setDisabled: async (input: { id: string; disabled: boolean }) => {
        const one = pool.find((entry) => entry.id === input.id)
        if (one && one.kind === 'apiKey') Object.assign(one, { disabled: input.disabled })
        return one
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
  const backend = new NextProviderSettings({
    models: async () => models,
    credentials: async () => credentials,
    settings: async () => settings,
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

  it('停用一把:乐观翻成停用,后端认了照旧', async () => {
    const { backend } = fakeBackend()
    await backend.credentials.get('default').ensure()
    const writing = backend.setDisabled('default', 'acme', 'k1', true)
    expect(backend.credentials.get('default').get().data?.[0]).toMatchObject({ disabled: true })
    expect(backend.keyWrites.isPending(backend.rowKey('k1'))).toBe(true)
    await writing
    expect(backend.credentials.get('default').get().data?.[0]).toMatchObject({ disabled: true })
  })

  it('查余额:点一次查一次,在查时那一行记「在查」,答回来换成读数', async () => {
    const { backend } = fakeBackend()
    const checking = backend.checkBalance('default', 'k1')
    expect(backend.live.getState().balances.k1).toEqual({ state: 'checking' })
    await checking
    expect(backend.live.getState().balances.k1).toEqual({ state: 'ok', available: true, items: [{ currency: 'CNY', total: '9' }] })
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

  it('「新会话用它」写的是本机这个工作区那一格(与模型抽屉同一处)', () => {
    const { backend } = fakeBackend()
    backend.useForNewSessions('work', 'acme', 'm1')
    expect(useNewSessionModels.getState().bySpace.work).toEqual({ providerId: 'acme', modelId: 'm1' })
  })
})
