/** `web_search` 能力：给查询词，拿回候选来源。规范输出只有 `WebSearchResult[]`。 */
import type { CapabilityManifest } from './capability-types.js'

export const WEB_SEARCH_CAPABILITY: CapabilityManifest = {
  id: 'web_search',
  surface: 'tool',
  usageUnit: 'request',
  effects: ['net_fetch'],
}

export interface WebSearchRequest {
  readonly query: string
  readonly count?: number
  readonly needContent?: boolean
  readonly signal: AbortSignal
}

export interface WebSearchResult {
  readonly title: string
  readonly url: string
  readonly snippet?: string
  readonly publishedAt?: string
  readonly siteName?: string
  readonly providerData?: Record<string, unknown>
}

export interface WebSearchProvider {
  search(request: WebSearchRequest): Promise<readonly WebSearchResult[]>
}
