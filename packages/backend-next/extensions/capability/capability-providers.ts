/** 能力 provider 的唯一登记处。加一家 = providers/<providerId>/ 建目录 + 这里一行。 */
import type { CapabilityManifest, CapabilityProvider } from './capability-types.js'
import { createCapabilityRegistry, type CapabilityRegistry } from './capability-registry.js'
import { OCR_CAPABILITY } from './capability-ocr.js'
import { WEB_FETCH_CAPABILITY } from './capability-web-fetch.js'
import { WEB_SEARCH_CAPABILITY } from './capability-web-search.js'
import { createBraveWebSearchProvider } from './providers/brave/capability-brave-web-search.js'
import { createDeepSeekOcrProvider } from './providers/deepseek/capability-deepseek-ocr.js'
import { createDeepSeekWebFetchProvider } from './providers/deepseek/capability-deepseek-web-fetch.js'
import { createDeepSeekWebSearchProvider } from './providers/deepseek/capability-deepseek-web-search.js'

export const CAPABILITY_MANIFESTS: readonly CapabilityManifest[] = [
  WEB_SEARCH_CAPABILITY,
  WEB_FETCH_CAPABILITY,
  OCR_CAPABILITY,
]

export const CAPABILITY_PROVIDERS: readonly CapabilityProvider<unknown>[] = [
  createDeepSeekWebSearchProvider(),
  createBraveWebSearchProvider(),
  createDeepSeekWebFetchProvider(),
  createDeepSeekOcrProvider(),
]

export function createBuiltinCapabilityRegistry(): CapabilityRegistry {
  return createCapabilityRegistry({
    manifests: CAPABILITY_MANIFESTS,
    providers: CAPABILITY_PROVIDERS,
  })
}
