/** `web_fetch` 能力：给一个 URL，拿回那一页的正文（Markdown / 文本）。 */
import type { CapabilityManifest } from './capability-types.js'

export const WEB_FETCH_CAPABILITY: CapabilityManifest = {
  id: 'web_fetch',
  surface: 'tool',
  usageUnit: 'request',
  effects: ['net_fetch'],
}

export interface WebFetchRequest {
  readonly url: string
  readonly signal: AbortSignal
}

export interface FetchedPage {
  readonly url: string
  readonly title?: string
  readonly markdown: string
  readonly publishedAt?: string
}

export interface WebFetchProvider {
  fetchPage(request: WebFetchRequest): Promise<FetchedPage>
}
