import { describe, expect, it } from 'vitest'
import type { ServiceCredential, ServiceProvider } from '../../data/provider-settings'
import {
  balanceTextOf,
  familyOrderOf,
  serviceAuthStatusOf,
  serviceConnectedCountOf,
  serviceFamiliesOf,
  servicePoolOf,
  serviceRailRowsOf,
  serviceTabsOf,
} from '../model-services'

/** 「模型服务」新后端那一块面的判据(S4-c):家由服务商自己说、钥匙池的「正在用」、订阅的登录态、名册副行。 */

const provider = (id: string, extra: Partial<ServiceProvider> = {}): ServiceProvider => ({
  id, name: id, family: id, kind: 'apiKey', balance: false, settings: null, ...extra,
})

const t = ((key: string, vars?: Record<string, unknown>) => `${key}${vars ? JSON.stringify(vars) : ''}`) as Parameters<typeof balanceTextOf>[0]

describe('家', () => {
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

  it('订阅的登录态:每个账号一行,要重新登录的读作过期;有一个登着就是登着', () => {
    const plan = provider('plan', { kind: 'subscription' })
    const status = serviceAuthStatusOf(plan, [
      { kind: 'subscription', id: 'o1', providerId: 'plan', account: 'a@b.c', needsLogin: true, disabled: false },
      { kind: 'subscription', id: 'o2', providerId: 'plan', account: 'd@e.f', needsLogin: false, disabled: false },
    ], '退不出去')
    expect(status).toMatchObject({ isLoggedIn: true, lastError: '退不出去', accounts: [{ entryId: 'o1', email: 'a@b.c', isExpired: true }, { entryId: 'o2', isExpired: false }] })
  })

  it('查余额那一句:在查、读数(人民币写 ¥,不够用了另说)、几种失败', () => {
    expect(balanceTextOf(t, undefined)).toBeNull()
    expect(balanceTextOf(t, { state: 'checking' })).toBe('modelServices.balanceChecking')
    expect(balanceTextOf(t, { state: 'ok', available: true, items: [{ currency: 'CNY', total: '12.3' }] })).toBe('modelServices.balanceAmount{"amount":"¥12.3"}')
    expect(balanceTextOf(t, { state: 'ok', available: false, items: [{ currency: 'XYZ', total: '1' }] })).toContain('modelServices.balanceShort')
    expect(balanceTextOf(t, { state: 'failed', failure: 'unauthorized', httpStatus: 401, message: '' })).toBe('modelServices.balanceUnauthorized')
    expect(balanceTextOf(t, { state: 'failed', failure: 'other', httpStatus: null, message: '没登记' })).toBe('modelServices.balanceFailedWith{"message":"没登记"}')
  })
})
