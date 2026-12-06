/**
 * capability —— 可替换能力的注册表与两只联网工具。
 *
 * 能力自述与 provider 都在这个扩展里；工具按 `ctx.spaceId` 从设置里取这个空间的选择，
 * 凭证经 `api.credentials`（模型服务商的钥匙）或 `api.secrets`（能力自己的钥匙）取。
 * 设计：`docs/design/capability-providers-2026-11.md`。
 */
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import { createBuiltinCapabilityRegistry } from './capability-providers.js'
import { capabilitySettingsSchema, selectionOf, type CapabilitySettings } from './capability-settings.js'
import { CapabilityOcrTool, CapabilityWebFetchTool, CapabilityWebSearchTool } from './capability-tools.js'
import type { CapabilityPorts, CapabilitySelection, ResolvedCapability } from './capability-types.js'

const EMPTY_SETTINGS: CapabilitySettings = { webSearch: 'auto', webFetch: 'auto', ocr: 'auto', braveApiKey: '' }

function portsOf(api: ExtensionApi): CapabilityPorts {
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
  }
}

export interface CapabilityExports extends Record<string, unknown> {
  /** 按空间解析一个能力。选择与凭证都按那个空间。 */
  resolve<T>(input: { capabilityId: string; spaceId: string; selection?: CapabilitySelection }): Promise<ResolvedCapability<T>>
  /** 这个空间给某个能力选的是哪家（`auto` 或 providerId）。 */
  selection(spaceId: string, key: 'webSearch' | 'webFetch' | 'ocr'): CapabilitySelection
}

export const capabilityExtension = defineExtension({
  manifest: {
    id: 'capability',
    name: '能力',
    version: '0.0.0',
    texts: ['capability-tool-web-search.md', 'capability-tool-web-fetch.md', 'capability-tool-ocr.md'],
    description: '可替换能力:web_search / web_fetch / ocr 的自述与 provider 注册表;联网工具按空间的设置选 provider,缺凭证直接报错、不换家。DeepSeek 的独立工具 API(/v1/tools/search、/v1/tools/fetch、/v1/tools/ocr)是第一批 provider;ocr 只在当前模型没有视觉能力时挂给模型。',
    settings: { version: 1, scope: 'space', schema: capabilitySettingsSchema },
  },
  activate(api): CapabilityExports {
    const registry = createBuiltinCapabilityRegistry()
    const ports = portsOf(api)
    const settings = (spaceId: string): CapabilitySettings => {
      try {
        return api.settings.in(spaceId).get<CapabilitySettings>() ?? EMPTY_SETTINGS
      } catch {
        return EMPTY_SETTINGS
      }
    }
    const toolDeps = { registry, ports, settings, files: api.files }
    const disposers = [
      api.tools.register(new CapabilityWebSearchTool(toolDeps)),
      api.tools.register(new CapabilityWebFetchTool(toolDeps)),
      api.tools.register(new CapabilityOcrTool(toolDeps)),
    ]
    api.onDispose(() => { for (const dispose of disposers) dispose() })
    return {
      resolve: (input) => registry.resolve({ ...input, ports }),
      selection: (spaceId, key) => selectionOf(settings(spaceId)[key]),
    }
  },
})
