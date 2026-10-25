import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { proxyContract, type ConnectivityCheck, type ConnectivityFailure, type ProxyContract, type ProxyState } from '@onething/contract/proxy'
import type { ProxySettings, TestProxyResponse } from '@shared/ipc/settings'
import { t, type MessageKey } from '../../i18n'
import type { NetworkSettingsBackend, ProxyView } from '../network-settings-backend'
import { nextApi } from './next-connection'

/**
 * **「网络」设置页的新后端那一套**(接缝 `../network-settings-backend.ts`,由 `network-settings-source.ts` 经
 * `chooseBackend` 挑)。新后端的出网代理是扩展 proxy 的一节全局设置,契约 `proxy`:
 *
 *  · **读** → `proxy.state`。`source` 是 `environment` 时设置里从没存过、后端照的是它启动时的环境变量,三格就是环境
 *    变量里的值 —— 交 `fromEnvironment: true`,页上那一行状态如实说「正在用环境变量里的代理」,而不是假装「已保存」;
 *  · **存** → `proxy.set`(存完就是 `source: settings`,后端下一次出网就照它,不用重启)。地址的三种错误码换成页上
 *    本来就有的那三句,别的退回后端原话;
 *  · **测** → `proxy.test`:后端经此刻出网的那条路去打连通性检查地址(10 秒超时)。页上只在设置已保存时才让测,
 *    所以测的就是 `proxy` 那一份,入参不用再传一遍。不通时的原因码换成字典里一句人话,底层的错误码接在后面。
 */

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
