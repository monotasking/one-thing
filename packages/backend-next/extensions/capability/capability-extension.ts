import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import type { ProxyExports } from '../proxy/proxy-extension.js'
import { createBuiltinCapabilityRegistry } from './capability-providers.js'
import { capabilitySettingsSchema, selectionOf, type CapabilitySettings } from './capability-settings.js'
import { CapabilityWebFetchTool, CapabilityWebSearchTool } from './capability-tools.js'
import type { CapabilityPorts, CapabilitySelection, ResolvedCapability } from './capability-types.js'
import { createPublicWeb, type PublicWeb } from './providers/local/capability-local-public-web.js'

const EMPTY_SETTINGS: CapabilitySettings = { webSearch: 'auto', webFetch: 'auto', braveApiKey: '' }

function portsOf(api: ExtensionApi, web: PublicWeb): CapabilityPorts {
  return {
    async credential(spaceId, credential) {
      if (credential.kind === 'secret') return (await api.secrets.get(credential.name)) ?? undefined
      if (credential.kind === 'setting') {
        const settings = api.settings.in(spaceId).get<CapabilitySettings>()
        const value = (settings as Record<string, unknown> | undefined)?.[credential.key]
        return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
      }
      const entries = await api.credentials.in(spaceId).forCapability(credential.providerId)
      return entries.find(entry => !entry.disabled && entry.failure === undefined)?.secret
    },
    fetch: () => globalThis.fetch,
    publicFetch: web.fetch,
    requirePublic: (url) => web.requirePublic(url),
  }
}

function throughProxy(api: ExtensionApi, url: URL): boolean {
  try {
    return api.extensions.use<ProxyExports>('proxy').carriesThroughProxy(url)
  } catch {
    return false
  }
}

export interface CapabilityExports extends Record<string, unknown> {
  /** 按空间解析一个能力。选择与凭证都按那个空间。 */
  resolve<T>(input: { capabilityId: string; spaceId: string; selection?: CapabilitySelection }): Promise<ResolvedCapability<T>>
  /** 这个空间给某个能力选的是哪家（`auto` 或 providerId）。 */
  selection(spaceId: string, key: 'webSearch' | 'webFetch'): CapabilitySelection
}

export const capabilityExtension = defineExtension({
  manifest: {
    id: 'capability',
    name: '能力',
    version: '0.0.0',
    texts: ['capability-tool-web-search.md', 'capability-tool-web-fetch.md'],
    description: '可替换能力:web_search / web_fetch 的自述与 provider 注册表;联网工具按空间的设置选 provider,指定了哪家就只用那家,缺凭证直接报错。web_search 有 DeepSeek 与 Brave。web_fetch 的 auto 先在本机抓(local:只读公网,每一跳都查地址,HTML 取正文转 Markdown,PDF 抽文字),网站拒绝、超时或正文要跑脚本时再请 DeepSeek 抓;内网地址、找不到的主机、404 不转给别家。正文标成外部内容,长页面按 28KB 分段,用 part 接着读。',
    settings: { version: 1, scope: 'space', schema: capabilitySettingsSchema },
  },
  activate(api): CapabilityExports {
    const registry = createBuiltinCapabilityRegistry()
    const web = createPublicWeb({ throughProxy: (url) => throughProxy(api, url), proxied: (...request) => globalThis.fetch(...request) })
    api.onDispose(() => { void web.close() })
    const ports = portsOf(api, web)
    const settings = (spaceId: string): CapabilitySettings => {
      try {
        return api.settings.in(spaceId).get<CapabilitySettings>() ?? EMPTY_SETTINGS
      } catch {
        return EMPTY_SETTINGS
      }
    }
    const toolDeps = { registry, ports, settings, now: () => api.clock.now() }
    const disposers = [
      api.tools.register(new CapabilityWebSearchTool(toolDeps)),
      api.tools.register(new CapabilityWebFetchTool(toolDeps)),
    ]
    api.onDispose(() => { for (const dispose of disposers) dispose() })
    return {
      resolve: (input) => registry.resolve({ ...input, ports }),
      selection: (spaceId, key) => selectionOf(settings(spaceId)[key]),
    }
  },
})
