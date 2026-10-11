import { defineExtension } from '@onething/backend-next/extension'
import { FakeProvider } from './fake-provider-provider.js'

export interface FakeProviderExports extends Record<string, unknown> {
  readonly provider: FakeProvider
}

export const fakeProviderExtension = defineExtension({
  manifest: {
    id: 'fake-provider',
    name: '假服务商',
    version: '0.0.0',
    description: '测试与门用的服务商:按脚本吐块与工具调用,没脚本时回显最后一句;能挂起等中止、能按指令抛错。',
  },
  activate(api) {
    const provider = new FakeProvider()
    api.providers.register(provider)
    const exports: FakeProviderExports = { provider }
    return exports
  },
})
