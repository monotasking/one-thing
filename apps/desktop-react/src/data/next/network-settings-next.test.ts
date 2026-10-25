import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { ConnectivityCheck, ProxyContract, ProxyState } from '@onething/contract/proxy'
import { describe, expect, it, vi } from 'vitest'
import { t } from '../../i18n'
import { NetworkSettingsNext, proxyViewOf, testResponseOf } from './network-settings-next'

/** 「网络」页的新后端那一套:契约 `proxy` 的三条摆成页上认的形。 */

function proxyApi(overrides: { state?: ProxyState; set?: (input: { enabled: boolean; url?: string; bypass?: string }) => Promise<ProxyState>; test?: () => Promise<ConnectivityCheck> }) {
  const set = vi.fn(overrides.set ?? (async (input) => ({ source: 'settings' as const, enabled: input.enabled, url: input.url ?? '', bypass: input.bypass ?? '' })))
  const client = {
    queries: {
      state: async () => overrides.state ?? { source: 'settings', enabled: false, url: '', bypass: '' },
      test: overrides.test ?? (async () => ({ ok: true, route: 'direct', status: 204, ms: 3 })),
    },
    commands: { set },
  } as unknown as ContractClient<ProxyContract>
  return { api: async () => client, set }
}

describe('NetworkSettingsNext', () => {
  it('读:source environment 交 fromEnvironment(页上说「正在用环境变量里的代理」),source settings 不交;bypass 摆进 bypassRules', async () => {
    expect(proxyViewOf({ source: 'environment', enabled: true, url: 'http://127.0.0.1:7890', bypass: 'localhost' })).toEqual({ enabled: true, url: 'http://127.0.0.1:7890', bypassRules: 'localhost', fromEnvironment: true })
    const { api } = proxyApi({ state: { source: 'settings', enabled: true, url: 'socks5://10.0.0.2:1080', bypass: '*.local' } })
    expect(await new NetworkSettingsNext(api).read()).toEqual({ enabled: true, url: 'socks5://10.0.0.2:1080', bypassRules: '*.local' })
  })

  it('存:经 proxy.set 交三格;地址的三个错误码换成页上那三句,别的原话照抛', async () => {
    const { api, set } = proxyApi({})
    expect(await new NetworkSettingsNext(api).save({ enabled: true, url: 'http://127.0.0.1:7890', bypassRules: 'localhost' })).toEqual({ enabled: true, url: 'http://127.0.0.1:7890', bypassRules: 'localhost' })
    expect(set).toHaveBeenCalledWith({ enabled: true, url: 'http://127.0.0.1:7890', bypass: 'localhost' })
    const cases: Array<[string, string]> = [['PROXY_URL_REQUIRED', t('network.urlRequired')], ['PROXY_URL_INVALID', t('network.urlInvalid')], ['PROXY_URL_PROTOCOL', t('network.urlProtocol')], ['SETTINGS_TOO_LARGE', '后端原话']]
    for (const [code, message] of cases) {
      const failing = proxyApi({ set: async () => { throw new ContractError(code, '后端原话') } })
      await expect(new NetworkSettingsNext(failing.api).save({ enabled: true, url: 'x' })).rejects.toThrow(message)
    }
  })

  it('测:通了答 success + status;不通时原因码换成字典里一句,底层错误码接在后面,有状态码的带上', async () => {
    expect(testResponseOf({ ok: true, route: 'proxy', status: 204, ms: 30 })).toEqual({ success: true, status: 204 })
    expect(testResponseOf({ ok: false, route: 'proxy', failure: 'proxy_unreachable', status: null, detail: 'ECONNREFUSED', ms: 2 })).toEqual({ success: false, error: `${t('network.testProxyUnreachable')} · ECONNREFUSED` })
    expect(testResponseOf({ ok: false, route: 'direct', failure: 'http', status: 503, detail: null, ms: 9 })).toEqual({ success: false, status: 503, error: t('network.testHttpStatus', { status: 503 }) })
    expect(testResponseOf({ ok: false, route: 'proxy', failure: 'timeout', status: null, detail: null, ms: 10_000 })).toEqual({ success: false, error: t('network.testTimeout') })
    const { api } = proxyApi({ test: async () => ({ ok: false, route: 'proxy', failure: 'proxy_rejected', status: 407, detail: 'HTTP 407', ms: 4 }) })
    expect(await new NetworkSettingsNext(api).test()).toEqual({ success: false, status: 407, error: `${t('network.testProxyRejected')} · HTTP 407` })
  })
})
