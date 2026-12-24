import type { CapabilityManifest } from './capability-types.js'

export const WEB_FETCH_CAPABILITY: CapabilityManifest = {
  id: 'web_fetch',
  surface: 'tool',
  usageUnit: 'request',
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

export type PageProblem =
  | 'bad-url'
  | 'internal-address'
  | 'unknown-host'
  | 'http-status'
  | 'redirect-loop'
  | 'timeout'
  | 'network'
  | 'too-large'
  | 'unsupported-type'
  | 'needs-script'
  | 'no-text'
  | 'pdf-unreadable'
  | 'pdf-no-text'
  | 'service-missed'
  | 'service-error'

const POINTLESS_ELSEWHERE: ReadonlySet<PageProblem> = new Set(['bad-url', 'internal-address', 'unknown-host', 'too-large', 'unsupported-type', 'pdf-unreadable', 'pdf-no-text'])

const GONE_STATUSES: ReadonlySet<unknown> = new Set([404, 410])

export class PageFetchError extends Error {
  override readonly name = 'PageFetchError'

  constructor(readonly problem: PageProblem, readonly detail: Readonly<Record<string, string | number>> = {}, readonly partial: FetchedPage | null = null) {
    super(`${problem} ${JSON.stringify(detail)}`)
  }

  get worthTryingElsewhere(): boolean {
    if (this.problem === 'http-status') return !GONE_STATUSES.has(this.detail.status)
    return !POINTLESS_ELSEWHERE.has(this.problem)
  }
}
