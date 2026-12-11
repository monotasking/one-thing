import type {
  SearchCapabilityManifestDto,
  SearchItemRef,
  SearchPreviewPayload,
  SearchStatusResponse,
} from '@shared/ipc/search'
import { createQuery, createQueryFamily, useQuery } from './kernel'
import type { QuerySnapshot } from './kernel'
import { resetSearchListing } from './search-listing-source'
import { searchPort } from './search-port'


const PALETTE_SURFACE = 'palette'

export const searchCapabilitiesQuery = createQuery<SearchCapabilityManifestDto[]>(
  'search.capabilities',
  async () => {
    const port = await searchPort()
    await port.ready()
    return await port.capabilities(PALETTE_SURFACE)
  },
)

export const searchStatusQuery = createQuery<SearchStatusResponse>(
  'search.status',
  async () => {
    const port = await searchPort()
    await port.ready()
    return await port.status()
  },
)

export function ensureSearchCatalog(): Promise<void> {
  return Promise.all([
    searchCapabilitiesQuery.ensure(),
    searchStatusQuery.ensure(),
  ]).then(() => undefined)
}

export function useSearchCapabilities(): readonly SearchCapabilityManifestDto[] {
  return useQuery(searchCapabilitiesQuery).data ?? []
}

export function useSearchIndexStatus(): SearchStatusResponse | undefined {
  return useQuery(searchStatusQuery).data
}


export interface SearchPreviewAnswer {
  preview?: SearchPreviewPayload
  error?: string
}

export type SearchPreviewMode = 'single' | 'compare' | 'batch'

export function searchPreviewKey(items: readonly SearchItemRef[], mode: SearchPreviewMode): string {
  return JSON.stringify([mode, items])
}

const PREVIEW_KEYS = 12
const recentPreviews: string[] = []

function rememberPreview(key: string): void {
  const at = recentPreviews.indexOf(key)
  if (at >= 0) recentPreviews.splice(at, 1)
  recentPreviews.push(key)
  while (recentPreviews.length > PREVIEW_KEYS) {
    const oldest = recentPreviews.shift()
    if (oldest !== undefined) searchPreviewQuery.drop(oldest)
  }
}

export const searchPreviewQuery = createQueryFamily<SearchPreviewAnswer>(
  'search.preview',
  async (ctx) => {
    const parsed: unknown = JSON.parse(ctx.key)
    if (!Array.isArray(parsed)) return {}
    const [mode, items] = parsed as [SearchPreviewMode, SearchItemRef[]]
    if (!Array.isArray(items) || items.length === 0) return {}
    const port = await searchPort()
    await port.ready()
    const response = await port.preview(items, mode)
    if (!response.success) return { error: response.error ?? 'preview failed' }
    return response.preview === undefined ? {} : { preview: response.preview }
  },
)

export function ensureSearchPreview(
  items: readonly SearchItemRef[],
  mode: SearchPreviewMode,
): Promise<void> {
  if (items.length === 0) return Promise.resolve()
  const key = searchPreviewKey(items, mode)
  rememberPreview(key)
  return searchPreviewQuery.get(key).ensure()
}

export function useSearchPreview(
  items: readonly SearchItemRef[],
  mode: SearchPreviewMode,
): QuerySnapshot<SearchPreviewAnswer> {
  return useQuery(searchPreviewQuery.get(items.length === 0 ? '' : searchPreviewKey(items, mode)))
}

export function resetSearchCatalog(): void {
  searchCapabilitiesQuery.reset()
  searchStatusQuery.reset()
  searchPreviewQuery.reset()
  recentPreviews.length = 0
  resetSearchListing()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetSearchCatalog()
  })
}
