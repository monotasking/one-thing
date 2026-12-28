import { describe, expect, it } from 'vitest'
import type { ServiceBalance, ServiceCredential, ServiceProvider } from '../../data/provider-settings'
import {
  balanceFailureText,
  familyCustomOf,
  familyEnabledOf,
  familyOrderOf,
  isServiceAddress,
  familyIdle,
  keyStatusOf,
  modelListStatusOf,
  moneyText,
  usageKeysOf,
  waitsForReset,
  serviceAccountNoteOf,
  serviceAuthStatusOf,
  enabledFirst,
  familyConfiguredOf,
  familyListedOf,
  serviceConnectedCountOf,
  serviceFamiliesOf,
  servicePoolOf,
  serviceRailRowsOf,
  serviceTabsOf,
} from '../model-services'
import { failureFact } from '../projection'

/** 「模型服务」新后端那一块面的判据(S4-c):家由服务商自己说、钥匙池的「正在用」、订阅的登录态、名册副行。 */

const provider = (id: string, extra: Partial<ServiceProvider> = {}): ServiceProvider => ({
  id, name: id, family: id, kind: 'apiKey', balance: false, billing: 'metered', settings: null, enabled: true, configured: true, listed: null, baseUrl: null, custom: null, shown: null, modelList: { source: 'catalog', fetchedAt: null, refreshing: false, problem: null, httpStatus: null }, ...extra,
})

const t = ((key: string, vars?: Record<string, unknown>) => `${key}${vars ? JSON.stringify(vars) : ''}`) as Parameters<typeof balanceFailureText>[0]

describe('家', () => {
  it('列不列:添加过就列,关着、没钥匙都一样;移除了就不列,有钥匙也一样;没动过的看开没开、有没有钥匙、换没换过地址;自定义端点总列', () => {
    const key: ServiceCredential = { kind: 'apiKey', id: 'k', providerId: 'a', label: null, last4: '0001', disabled: true }
    const listed = (extra: Partial<ServiceProvider>, credentials: ServiceCredential[] = []) =>
      familyListedOf(serviceFamiliesOf([provider('a', { enabled: false, configured: false, ...extra })])[0]!, credentials)
    expect(listed({ listed: true })).toBe(true)
    expect(listed({ listed: false, configured: true }, [key])).toBe(false)
    expect(listed({})).toBe(false)
    expect(listed({ configured: true })).toBe(false)
    expect(listed({ enabled: true })).toBe(true)
    expect(listed({}, [key])).toBe(true)
    expect(listed({ baseUrl: { value: null, fallback: 'https://a.test' } })).toBe(false)
    expect(listed({ baseUrl: { value: 'https://relay.test', fallback: 'https://a.test' } })).toBe(true)
    expect(listed({ custom: { baseUrl: 'https://own.test', thinkingWire: 'none' } })).toBe(true)
    expect(listed({ configured: null })).toBe(true)
  })

  it('有没有钥匙:后端说配过,或池子里有(停用着的也算);一家里有一种接法有就算', () => {
    const pair = (configured: boolean) => serviceFamiliesOf([provider('a', { configured: false }), provider('a-plan', { family: 'a', kind: 'subscription', configured })])[0]!
    expect(familyConfiguredOf(pair(false), [])).toBe(false)
    expect(familyConfiguredOf(pair(true), [])).toBe(true)
    expect(familyConfiguredOf(pair(false), [{ kind: 'apiKey', id: 'k', providerId: 'a', label: null, last4: '0001', disabled: true }])).toBe(true)
  })

  it('开启的排前面,各自保持原来的先后;位置按打开时的开关算,中途开关不挪', () => {
    const familiesOf = (off: readonly string[]) => serviceFamiliesOf(['a', 'b', 'c', 'd'].map((id) => provider(id, { enabled: !off.includes(id) })))
    const ids = (off: readonly string[], atOpen: readonly string[]) => enabledFirst(familiesOf(off), new Map(['a', 'b', 'c', 'd'].map((id) => [id, !atOpen.includes(id)]))).map((one) => one.id)
    expect(ids(['a', 'c'], ['a', 'c'])).toEqual(['b', 'd', 'a', 'c'])
    expect(ids(['b', 'c'], ['a', 'c'])).toEqual(['b', 'd', 'a', 'c'])
    expect(enabledFirst(familiesOf(['a']), new Map()).map((one) => one.id)).toEqual(['b', 'c', 'd', 'a'])
  })

  it('同一个 family 的几种接法是一家:家按第一次出现排,id 就是家名的那一位排第一,家名取它的名字', () => {
    const providers = [provider('plan', { name: '订阅', family: 'acme', kind: 'subscription' }), provider('solo', { name: '单家' }), provider('acme', { name: 'Acme' })]
    expect(familyOrderOf(providers).map((members) => members.map((one) => one.id))).toEqual([['acme', 'plan'], ['solo']])
    expect(serviceFamiliesOf(providers).map((family) => [family.id, family.name, family.members.map((one) => one.id)])).toEqual([
      ['acme', 'Acme', ['acme', 'plan']],
      ['solo', '单家', ['solo']],
    ])
    expect(serviceFamiliesOf([provider('plan', { name: '订阅', family: 'acme' })])[0]?.name).toBe('订阅')
  })

  it('名册副行:每种接法一段名字 + 一段现状;凭证读不到说「状态未知」不说「未配置」;接上了几家', () => {
    const families = serviceFamiliesOf([provider('acme', { name: 'Acme' }), provider('plan', { name: '订阅', family: 'acme', kind: 'subscription' }), provider('solo')])
    const credentials: ServiceCredential[] = [
      { kind: 'apiKey', id: 'k1', providerId: 'acme', label: null, last4: '0001', disabled: true },
      { kind: 'subscription', id: 'o1', providerId: 'plan', account: 'a@b.c', needsLogin: true, disabled: false },
    ]
    const rows = serviceRailRowsOf(families, credentials, true)
    expect(rows[0]?.facts.map((fact) => fact.key)).toEqual(['providers.modeApi', 'modelServices.factAllDisabled', 'providers.factRaw', 'modelServices.factNeedsLogin'])
    expect(rows[0]?.tone).toBe('warn')
    expect(rows[1]?.facts.map((fact) => fact.key)).toEqual(['providers.modeApi', 'providers.factUnconfigured'])
    expect(rows[1]?.tone).toBe('idle')
    expect(serviceRailRowsOf(families, [], false)[1]?.facts.map((fact) => fact.key)).toEqual(['providers.modeApi', 'providers.factUnknown'])
    expect(serviceConnectedCountOf(families, credentials)).toBe(0)
    expect(serviceConnectedCountOf(families, [{ ...credentials[1]!, needsLogin: false } as ServiceCredential])).toBe(1)
    expect(serviceTabsOf(families[0]!, credentials, true).map((tab) => [tab.providerId, tab.kind])).toEqual([['acme', 'api'], ['plan', 'subscription']])
  })
})

describe('钥匙池与账号', () => {
  it('「正在用」= 排在最前、没停用的那一把;停用的那一行带 disabled', () => {
    const acme = provider('acme')
    const credentials: ServiceCredential[] = [
      { kind: 'apiKey', id: 'k1', providerId: 'acme', label: '主', last4: '0001', disabled: true },
      { kind: 'apiKey', id: 'k2', providerId: 'acme', label: null, last4: '0002', disabled: false },
      { kind: 'apiKey', id: 'x', providerId: 'other', label: null, last4: '9999', disabled: false },
    ]
    expect(servicePoolOf(acme, credentials).rows.map((row) => [row.id, row.ordinal, row.label, row.preview, row.disabled, row.inUse])).toEqual([
      ['k1', 1, '主', '••••0001', true, false],
      ['k2', 2, '', '••••0002', false, true],
    ])
  })

  it('后端说了「正在用」就听后端的(一把出错换到下一把之后它跟着挪);出过错的那一行带原因与时刻', () => {
    const acme = provider('acme')
    const credentials: ServiceCredential[] = [
      { kind: 'apiKey', id: 'k1', providerId: 'acme', label: null, last4: '0001', disabled: false, inUse: false, failure: { fault: 'quota', at: 100 } },
      { kind: 'apiKey', id: 'k2', providerId: 'acme', label: null, last4: '0002', disabled: false, inUse: true },
    ]
    expect(servicePoolOf(acme, credentials).rows.map((row) => [row.id, row.inUse, row.failure ?? null])).toEqual([
      ['k1', false, { fault: 'quota', at: 100 }],
      ['k2', true, null],
    ])
    const allSidelined = credentials.map((one) => ({ ...one, inUse: false })) as ServiceCredential[]
    expect(servicePoolOf(acme, allSidelined).rows.map((row) => row.inUse)).toEqual([false, false])
  })

  it('出错那一句:原因 + 刚刚 / 几分钟前 / 几小时前 / 几天前(不足一档按下取整)', () => {
    const at = 1_000_000
    expect(failureFact({ fault: 'quota', at }, at + 59_999)).toEqual({ reason: 'modelServices.keyFailQuota', when: { key: 'modelServices.keyFailedJustNow' } })
    expect(failureFact({ fault: 'rate-limited', at }, at + 3 * 60_000 + 5)).toEqual({ reason: 'modelServices.keyFailRateLimited', when: { key: 'modelServices.keyFailedMinutes', vars: { count: 3 } } })
    expect(failureFact({ fault: 'invalid', at }, at + 2 * 3_600_000)).toEqual({ reason: 'modelServices.keyFailInvalid', when: { key: 'modelServices.keyFailedHours', vars: { count: 2 } } })
    expect(failureFact({ fault: 'forbidden', at }, at + 3 * 86_400_000)).toEqual({ reason: 'modelServices.keyFailForbidden', when: { key: 'modelServices.keyFailedDays', vars: { count: 3 } } })
    expect(failureFact({ fault: 'quota', at }, at - 5_000).when.key).toBe('modelServices.keyFailedJustNow')
  })

  it('订阅账号那一句:「正在用」与上次出错;登录被拒说「登录失效」;都没有答 null', () => {
    const plan = provider('plan', { kind: 'subscription' })
    const credentials: ServiceCredential[] = [
      { kind: 'subscription', id: 'o1', providerId: 'plan', account: 'a@b.c', needsLogin: false, disabled: false, inUse: false, failure: { fault: 'invalid', at: 0 } },
      { kind: 'subscription', id: 'o2', providerId: 'plan', account: 'd@e.f', needsLogin: false, disabled: false, inUse: true, failure: { fault: 'quota', at: 0 } },
      { kind: 'subscription', id: 'o3', providerId: 'plan', account: 'g@h.i', needsLogin: false, disabled: false, inUse: false },
    ]
    expect(serviceAccountNoteOf(t, plan, credentials, 'o1', 30_000)).toBe('modelServices.keyFailedJustNow{"reason":"modelServices.accountFailInvalid"}')
    expect(serviceAccountNoteOf(t, plan, credentials, 'o2', 120_000)).toBe('modelServices.keyInUse · modelServices.keyFailedMinutes{"count":2,"reason":"modelServices.keyFailQuota"}')
    expect([serviceAccountNoteOf(t, plan, credentials, 'o3'), serviceAccountNoteOf(t, plan, credentials, 'ghost')]).toEqual([null, null])
  })

  it('订阅的登录态:每个账号一行,要重新登录的读作过期;有一个登着就是登着', () => {
    const plan = provider('plan', { kind: 'subscription' })
    const status = serviceAuthStatusOf(plan, [
      { kind: 'subscription', id: 'o1', providerId: 'plan', account: 'a@b.c', needsLogin: true, disabled: false },
      { kind: 'subscription', id: 'o2', providerId: 'plan', account: 'd@e.f', needsLogin: false, disabled: false },
    ], '退不出去')
    expect(status).toMatchObject({ isLoggedIn: true, lastError: '退不出去', accounts: [{ entryId: 'o1', email: 'a@b.c', isExpired: true }, { entryId: 'o2', isExpired: false }] })
  })

  it('余额:人民币、美元写符号,别的写币种;没查到按原因说', () => {
    expect([moneyText({ currency: 'CNY', total: '12.3' }), moneyText({ currency: 'XYZ', total: '1' })]).toEqual(['¥12.3', '1 XYZ'])
    expect(balanceFailureText(t, { state: 'failed', failure: 'unauthorized', httpStatus: 401, message: '' })).toBe('modelServices.balanceUnauthorized')
    expect(balanceFailureText(t, { state: 'failed', failure: 'other', httpStatus: null, message: '没登记' })).toBe('modelServices.balanceFailedWith{"message":"没登记"}')
  })

  const keyOf = (id: string, extra: Partial<Extract<ServiceCredential, { kind: 'apiKey' }>> = {}): ServiceCredential => ({ kind: 'apiKey', id, providerId: 'acme', label: null, last4: '0001', disabled: false, ...extra })
  const limitsOf = (percent: number, resetsAt: number | null): ServiceBalance => ({ state: 'ok', items: [], available: percent < 100, topUpUrl: null, limits: [{ window: 'fiveHour', percent, resetsAt }, { window: 'week', percent: 10, resetsAt: null }] })

  it('密钥的状态只有一个词:没事不写;停用过的说怎么再用;额度用完时知道几点恢复就写几点', () => {
    const now = new Date(2026, 9, 25, 9, 0).getTime()
    const statusOf = (extra: Parameters<typeof keyOf>[1], balance?: ServiceBalance) => keyStatusOf(t, servicePoolOf(provider('acme'), [keyOf('k1', extra)]).rows[0]!, balance, now)
    const quota = { failure: { fault: 'quota' as const, at: now } }
    expect(statusOf({})).toBeNull()
    expect(statusOf({ disabled: true })).toEqual({ word: 'modelServices.keyDisabled', detail: 'modelServices.keyDisabledHow' })
    expect(statusOf({ failure: { fault: 'invalid', at: now } })?.word).toBe('modelServices.keyInvalid')
    expect(statusOf(quota)?.word).toBe('modelServices.keyQuota')
    expect(statusOf(quota, limitsOf(40, now + 60_000))?.word).toBe('modelServices.keyQuota')
    expect(statusOf(quota, limitsOf(100, new Date(2026, 9, 25, 14, 30).getTime()))).toEqual({ word: 'modelServices.keyBack{"when":"14:30"}', detail: 'modelServices.limitReached{"limits":"modelServices.limitFiveHour"}' })
    expect(statusOf(quota, limitsOf(100, new Date(2026, 10, 4, 8, 0).getTime()))?.word).toBe('modelServices.keyBack{"when":"11-04"}')
    expect(statusOf(quota, limitsOf(100, null))?.word).toBe('modelServices.keyQuota')
  })

  it('查用量:查正在用的那一把和额度用完的那几把,坏的、停用的不查;这家不给查就一把都不查', () => {
    const acme = provider('acme', { balance: true })
    const keys = [keyOf('bad', { failure: { fault: 'invalid', at: 0 } }), keyOf('empty', { failure: { fault: 'quota', at: 0 } }), keyOf('now', { inUse: true }), keyOf('spare'), keyOf('off', { disabled: true, failure: { fault: 'quota', at: 0 } })]
    expect(usageKeysOf(acme, keys)).toEqual({ current: 'now', all: ['empty', 'now'] })
    expect(usageKeysOf(acme, [keyOf('bad', { inUse: true, failure: { fault: 'invalid', at: 0 } })])).toEqual({ current: null, all: [] })
    expect(usageKeysOf(provider('acme'), keys)).toEqual({ current: null, all: [] })
  })

  it('左栏:限额到了会自己恢复,不算要处理;停用的和从来没接上的算没在用', () => {
    const [family] = serviceFamiliesOf([provider('acme', { balance: true, configured: false })])
    const keys = [keyOf('k1', { inUse: true, failure: { fault: 'quota', at: 0 } })]
    expect([waitsForReset(family!, keys, { k1: limitsOf(100, 5) }), waitsForReset(family!, keys, { k1: limitsOf(99, 5) }), waitsForReset(family!, keys, {})]).toEqual([true, false, false])
    expect([familyIdle(family!, keys, true), familyIdle(family!, [], true), familyIdle(serviceFamiliesOf([provider('acme', { enabled: false })])[0]!, keys, true)]).toEqual([false, true, true])
  })
})

describe('启用、自定义端点、型号表的来处', () => {
  it('一家有一种接法启用着就算启用;停用了的那一家名册副行只写「已停用」、状态点灭;用户自己加的端点进「自定义」那一组', () => {
    const families = serviceFamiliesOf([
      provider('acme', { enabled: false }), provider('acme-plan', { family: 'acme', kind: 'subscription', enabled: false }),
      provider('custom-1', { name: '本机', custom: { baseUrl: 'http://127.0.0.1:8000/v1', thinkingWire: 'none' } }),
    ])
    expect(families.map((family) => [family.id, familyEnabledOf(family), familyCustomOf(family)])).toEqual([['acme', false, false], ['custom-1', true, true]])
    const rows = serviceRailRowsOf(families, [], true)
    expect(rows.map((row) => [row.familyId, row.tone, row.group, row.custom, row.facts.map((fact) => fact.key)])).toEqual([
      ['acme', 'off', 'cloud', false, ['providers.factDisabled']],
      ['custom-1', 'idle', 'custom', true, ['providers.modeApi', 'providers.factUnconfigured']],
    ])
  })

  it('模型列表的一句状态:正在获取、取不到为什么,再说此刻列的是上次的还是内置的;一型都没有就不说「先用」;没接上、正常、这家不给列表都不说', () => {
    const vendor = (extra: Partial<NonNullable<ServiceProvider['modelList']>>) => provider('acme', { name: 'Acme', modelList: { source: 'vendor', fetchedAt: 1, refreshing: false, problem: null, httpStatus: null, ...extra } })
    expect(modelListStatusOf(t, vendor({ refreshing: true }), true, 3)).toBe('modelServices.listRefreshing{"name":"Acme"}')
    expect(modelListStatusOf(t, vendor({ problem: 'unreachable' }), true, 3)).toBe('modelServices.listWithFallback{"reason":"modelServices.listUnreachable{\\"name\\":\\"Acme\\"}","fallback":"modelServices.listKeepLast"}')
    expect(modelListStatusOf(t, vendor({ source: 'catalog', problem: 'failed', httpStatus: 500 }), true, 3)).toContain('modelServices.listKeepBuiltin')
    expect(modelListStatusOf(t, vendor({ source: 'catalog', problem: 'rejected' }), true, 0)).toBe('modelServices.listRejected{"name":"Acme"}')
    expect([modelListStatusOf(t, vendor({}), true, 3), modelListStatusOf(t, vendor({ problem: 'rejected' }), false, 3), modelListStatusOf(t, vendor({ problem: 'unsupported' }), true, 3), modelListStatusOf(t, provider('acme', { modelList: null }), true, 3)]).toEqual([null, null, null, null])
  })

  it('服务地址只认 http / https 网址', () => {
    expect(['https://relay.test/v1', 'http://127.0.0.1:8000/v1', 'ftp://x.test', 'relay.test/v1', ''].map(isServiceAddress)).toEqual([true, true, false, false, false])
  })
})
