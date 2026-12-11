import {
  searchRouter,
  type SearchCapabilityManifestDto,
  type SearchFilters,
  type SearchItemRef,
  type SearchPreviewPayload,
  type SearchPreviewResponse,
  type SearchResponse,
  type SearchStatusResponse,
} from '@shared/ipc/search'

export interface SearchPort {
  ready(): Promise<unknown>
  query(
    query: string,
    category: string,
    limit: number,
    filters?: SearchFilters,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<SearchResponse>
  capabilities(surface?: string): Promise<SearchCapabilityManifestDto[]>
  status(): Promise<SearchStatusResponse>
  invoke(
    capability: string,
    actionId: string,
    items?: readonly SearchItemRef[],
  ): Promise<{ success: boolean; error?: string }>
  preview(
    items: readonly SearchItemRef[],
    mode: 'single' | 'compare' | 'batch',
    query?: string,
  ): Promise<{
    success: boolean
    preview?: SearchPreviewPayload
    error?: string
    reason?: SearchPreviewResponse['reason']
  }>
}

let port: SearchPort | undefined

export function configureSearchPort(next: SearchPort | undefined): void {
  port = next
}

async function realPort(): Promise<SearchPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const searchApi = client.api(searchRouter)
  return {
    ready: () => whenConnected(),
    query: async (query, category, limit, filters, cursor, signal) => {
      const response = await searchApi.query(
        {
          query,
          category,
          limit,
          ...(filters === undefined || Object.keys(filters).length === 0 ? {} : { filters }),
          ...(cursor === undefined ? {} : { cursor }),
        },
        signal === undefined ? undefined : { signal },
      )
      return { ...response, results: response.results ?? [] }
    },
    invoke: (capability, actionId, items) => searchApi.invoke({
      capability,
      actionId,
      items: [...(items ?? [])],
    }),
    preview: (items, mode, query) => searchApi.preview({
      items: [...items],
      mode,
      ...(query === undefined ? {} : { query }),
    }),
    capabilities: async surface => {
      const response = await searchApi.capabilities(surface === undefined ? {} : { surface })
      return response.capabilities ?? []
    },
    status: () => searchApi.status({}),
  }
}

let pending: Promise<SearchPort> | undefined

export function searchPort(): Promise<SearchPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
