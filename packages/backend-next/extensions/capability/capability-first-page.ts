import { PageFetchError, type FetchedPage, type WebFetchProvider, type WebFetchRequest } from './capability-web-fetch.js'

export interface PageSource {
  readonly providerId: string
  readonly impl: WebFetchProvider
}

export interface PageFailure {
  readonly providerId: string
  readonly error: PageFetchError
}

export type FirstPage =
  | { readonly kind: 'page' | 'partial'; readonly page: FetchedPage; readonly failures: readonly PageFailure[] }
  | { readonly kind: 'none'; readonly failures: readonly PageFailure[] }

export async function firstPage(sources: readonly PageSource[], request: WebFetchRequest): Promise<FirstPage> {
  const failures: PageFailure[] = []
  for (const { providerId, impl } of sources) {
    try {
      return { kind: 'page', page: await impl.fetchPage(request), failures }
    } catch (err) {
      if (request.signal.aborted || !(err instanceof PageFetchError)) throw err
      failures.push({ providerId, error: err })
      if (!err.worthTryingElsewhere) break
    }
  }
  const partial = failures.find(({ error }) => error.partial !== null)?.error.partial
  return partial ? { kind: 'partial', page: partial, failures } : { kind: 'none', failures }
}
