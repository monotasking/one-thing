import type { AppSettings, ProxySettings } from '@shared/ipc/settings'
import { DEFAULT_NETWORK_SETTINGS } from '@shared/defaults/network'
import { networkSettingsPort } from './network-settings-port'
import type { NetworkSettingsBackend, ProxyView } from './network-settings-backend'
import { t } from '../i18n'

/**
 * **旧后端那一套代理设置读写**(从 `network-settings-source.ts` 原样搬来;冻结,只修 bug)。接缝是
 * `network-settings-backend.ts`,由 `network-settings-source.ts` 经 `chooseBackend` 挑。
 *
 * 旧后端的设置是一整份 `AppSettings`:每次写之前当场读一份新的,只换 `network.proxy` 一格,其余原样写回。
 */
function toProxySettings(settings: Pick<AppSettings, 'network'>): ProxyView {
  return { ...DEFAULT_NETWORK_SETTINGS.proxy, ...settings.network?.proxy }
}

export const legacyNetworkSettings: NetworkSettingsBackend = {
  async read() {
    const response = await (await networkSettingsPort()).readSettings()
    if (!response.success || !response.settings) throw new Error(response.error || t('network.loadFailed'))
    return toProxySettings(response.settings)
  },
  async save(proxy: ProxySettings) {
    const port = await networkSettingsPort()
    // Read immediately before each serialized write; preserve every other setting.
    const current = await port.readSettings()
    if (!current.success || !current.settings) throw new Error(current.error || t('network.loadFailed'))
    const response = await port.saveSettings({
      ...current.settings,
      network: { ...current.settings.network, proxy },
    })
    if (!response.success) throw new Error(response.error || t('network.saveFailed'))
    return response.settings ? toProxySettings(response.settings) : proxy
  },
  async test(proxy: ProxySettings) {
    return (await networkSettingsPort()).testProxy(proxy)
  },
}
