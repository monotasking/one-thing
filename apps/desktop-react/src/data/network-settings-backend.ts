import type { ProxySettings, TestProxyResponse } from '@shared/ipc/settings'

export interface ProxyView extends ProxySettings {
  readonly fromEnvironment?: boolean
}

export interface NetworkSettingsBackend {
  read(): Promise<ProxyView>
  save(proxy: ProxySettings): Promise<ProxyView>
  test(proxy: ProxySettings): Promise<TestProxyResponse>
}
