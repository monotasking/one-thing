import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { proxyContract, type ConnectivityCheck, type ConnectivityFailure, type ProxyContract, type ProxyState } from '@onething/contract/proxy'
import type { ProxySettings, TestProxyResponse } from '@shared/ipc/settings'
import { t, type MessageKey } from '../../i18n'
import type { NetworkSettingsBackend, ProxyView } from '../network-settings-backend'
import { nextApi } from './next-connection'


const SAVE_ERRORS: Partial<Record<string, MessageKey>> = {
  PROXY_URL_REQUIRED: 'network.urlRequired',
  PROXY_URL_INVALID: 'network.urlInvalid',
  PROXY_URL_PROTOCOL: 'network.urlProtocol',
}

const TEST_FAILURES: Record<ConnectivityFailure, MessageKey> = {
  timeout: 'network.testTimeout',
  proxy_unreachable: 'network.testProxyUnreachable',
  proxy_rejected: 'network.testProxyRejected',
  unreachable: 'network.testUnreachable',
  http: 'network.testHttpStatus',
  failed: 'network.testOther',
}

export function proxyViewOf(state: ProxyState): ProxyView {
  return { enabled: state.enabled, url: state.url, bypassRules: state.bypass, ...(state.source === 'environment' ? { fromEnvironment: true } : {}) }
}

export function testResponseOf(check: ConnectivityCheck): TestProxyResponse {
  if (check.ok) return { success: true, status: check.status }
  const sentence = t(TEST_FAILURES[check.failure], { status: check.status ?? '' })
  return {
    success: false,
    ...(check.status === null ? {} : { status: check.status }),
    error: check.detail === null ? sentence : `${sentence} · ${check.detail}`,
  }
}

export class NetworkSettingsNext implements NetworkSettingsBackend {
  constructor(private readonly api: () => Promise<ContractClient<ProxyContract>> = () => nextApi(proxyContract)) {}

  async read(): Promise<ProxyView> {
    return proxyViewOf(await (await this.api()).queries.state({}))
  }

  async save(proxy: ProxySettings): Promise<ProxyView> {
    try {
      return proxyViewOf(await (await this.api()).commands.set({ enabled: proxy.enabled, url: proxy.url, bypass: proxy.bypassRules ?? '' }))
    } catch (error) {
      const key = error instanceof ContractError ? SAVE_ERRORS[error.code] : undefined
      throw key === undefined ? error : new Error(t(key))
    }
  }

  async test(): Promise<TestProxyResponse> {
    return testResponseOf(await (await this.api()).queries.test({}))
  }
}
