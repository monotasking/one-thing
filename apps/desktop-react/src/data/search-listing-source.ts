import type {
  SearchActionDescriptor,
  SearchFilters,
  SearchItemRef,
  SearchResponse,
  SearchResult,
} from '@shared/ipc/search'
import { appendPage, landScan, landScanError, markPageError } from '../search/paging'
import { getLogger } from '../services/log'
import { createMutation, createQueryFamily, useQueryHeld } from './kernel'
import type { HeldSnapshot } from './kernel'
import type { FetchContext } from './kernel'
import { searchPort } from './search-port'



export type SearchAsk = string | readonly string[]

function normalizeAsk(ask: SearchAsk): string | string[] {
  if (typeof ask === 'string') return ask
  return ask.length === 1 ? ask[0] : [...ask]
}

export function searchListingKey(
  ask: SearchAsk,
  query: string,
  filters?: SearchFilters,
): string {
  return JSON.stringify([normalizeAsk(ask), query.trim(), filters ?? {}])
}

interface ParsedKey {
  capabilities: string[]
  query: string
  filters: SearchFilters
}

const EMPTY_PARSE: ParsedKey = { capabilities: [], query: '', filters: {} }

function parseKey(key: string): ParsedKey {
  try {
    const parsed: unknown = JSON.parse(key)
    if (!Array.isArray(parsed)) return EMPTY_PARSE
    const [ask, query, filters] = parsed as [unknown, unknown, unknown]
    if (typeof query !== 'string') return EMPTY_PARSE
    const capabilities = typeof ask === 'string'
      ? [ask]
      : Array.isArray(ask) && ask.every(id => typeof id === 'string')
        ? (ask as string[])
        : []
    if (capabilities.length === 0 || capabilities.some(id => id.length === 0)) return EMPTY_PARSE
    return {
      capabilities,
      query,
      filters: typeof filters === 'object' && filters !== null ? (filters as SearchFilters) : {},
    }
  } catch {
    return EMPTY_PARSE
  }
}


export interface SearchBlock {
  readonly capability: string
  readonly rows: readonly SearchResult[]
  readonly actions?: readonly SearchActionDescriptor[]
  readonly cursor?: string
  readonly total?: number
  readonly relaxed?: number
  readonly scanning?: boolean
  readonly partial?: boolean
  readonly exhausted: boolean
  readonly error?: string
  readonly pageError?: string
  readonly pages: number
}

export interface SearchListing {
  readonly mode: 'browse' | 'overview' | 'single'
  readonly query: string
  readonly blocks: readonly SearchBlock[]
  readonly total?: number
  readonly relaxed?: number
  readonly index?: SearchResponse['index']
  readonly actions?: readonly SearchActionDescriptor[]
}

export interface SearchPage {
  readonly rows: readonly SearchResult[]
  readonly cursor?: string
  readonly total?: number
  readonly relaxed?: number
  readonly partial?: boolean
  readonly actions?: readonly SearchActionDescriptor[]
}

interface BlockInput {
  capability: string
  rows: readonly SearchResult[]
  cursor?: string
  total?: number
  relaxed?: number
  actions?: readonly SearchActionDescriptor[]
  error?: string
  pageError?: string
  scanning?: boolean
  partial?: boolean
  pages: number
}

export function blockOf(input: BlockInput): SearchBlock {
  return {
    capability: input.capability,
    rows: input.rows,
    ...(input.actions === undefined ? {} : { actions: input.actions }),
    ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    ...(input.total === undefined ? {} : { total: input.total }),
    ...(input.relaxed === undefined ? {} : { relaxed: input.relaxed }),
    ...(input.error === undefined ? {} : { error: input.error }),
    ...(input.pageError === undefined ? {} : { pageError: input.pageError }),
    ...(input.scanning === true ? { scanning: true } : {}),
    ...(input.partial === true ? { partial: true } : {}),
    exhausted: input.cursor === undefined,
    pages: input.pages,
  }
}

function pageOf(response: SearchResponse): SearchPage {
  return {
    rows: response.results,
    ...(response.cursor === undefined ? {} : { cursor: response.cursor }),
    ...(response.total === undefined ? {} : { total: response.total }),
    ...(response.relaxed === undefined ? {} : { relaxed: response.relaxed }),
    ...(response.partial === true ? { partial: true } : {}),
    ...(response.actions === undefined ? {} : { actions: response.actions }),
  }
}


export const SEARCH_LISTING_PAGE = 20


const CACHE_KEYS = 24
const recent: string[] = []

function remember(key: string): void {
  const at = recent.indexOf(key)
  if (at >= 0) recent.splice(at, 1)
  recent.push(key)
  while (recent.length > CACHE_KEYS) {
    const oldest = recent.shift()
    if (oldest !== undefined) searchListingQuery.drop(oldest)
  }
}


type Port = Awaited<ReturnType<typeof searchPort>>

const log = getLogger('search.listing')

async function fetchOne(
  port: Port,
  capability: string,
  query: string,
  filters: SearchFilters,
  signal?: AbortSignal,
): Promise<SearchListing> {
  const response = await port.query(query, capability, SEARCH_LISTING_PAGE, filters, undefined, signal)
  if (!response.success) throw new Error(response.error ?? 'search failed')

  if (response.groups !== undefined) {
    const carried = new Set(
      response.groups.flatMap(group => (group.actions ?? []).map(action => action.id)),
    )
    const pageActions = (response.actions ?? []).filter(action => !carried.has(action.id))
    return {
      mode: 'overview',
      query,
      blocks: response.groups.map(group => (
        group.deferred === true
          ? blockOf({ capability: group.capability, rows: [], scanning: true, pages: 1 })
          : blockOf({
            capability: group.capability,
            rows: group.results,
            ...(group.cursor === undefined ? {} : { cursor: group.cursor }),
            ...(group.total === undefined ? {} : { total: group.total }),
            ...(group.relaxed === undefined ? {} : { relaxed: group.relaxed }),
            ...(group.actions === undefined ? {} : { actions: group.actions }),
            ...(group.error === undefined ? {} : { error: group.error }),
            ...(group.partial === true ? { partial: true } : {}),
            pages: 1,
          })
      )),
      ...(response.total === undefined ? {} : { total: response.total }),
      ...(response.relaxed === undefined ? {} : { relaxed: response.relaxed }),
      ...(response.index === undefined ? {} : { index: response.index }),
      ...(pageActions.length === 0 ? {} : { actions: pageActions }),
    }
  }

  const { actions: _pageActions, ...page } = pageOf(response)
  return {
    mode: 'single',
    query,
    blocks: [blockOf({ capability, ...page, pages: 1 })],
    ...(response.total === undefined ? {} : { total: response.total }),
    ...(response.relaxed === undefined ? {} : { relaxed: response.relaxed }),
    ...(response.index === undefined ? {} : { index: response.index }),
    ...(response.actions === undefined ? {} : { actions: response.actions }),
  }
}

async function fetchBrowse(
  port: Port,
  capabilities: readonly string[],
  query: string,
  filters: SearchFilters,
  signal?: AbortSignal,
): Promise<SearchListing> {
  const blocks = await Promise.all(capabilities.map(async (capability) => {
    try {
      const response = await port.query(query, capability, SEARCH_LISTING_PAGE, filters, undefined, signal)
      if (!response.success) throw new Error(response.error ?? 'search failed')
      return blockOf({ capability, ...pageOf(response), pages: 1 })
    } catch (error) {
      return blockOf({
        capability,
        rows: [],
        error: error instanceof Error ? error.message : String(error),
        pages: 1,
      })
    }
  }))
  return { mode: 'browse', query, blocks }
}

async function replay(
  port: Port,
  head: SearchListing,
  parsed: ParsedKey,
  previous: SearchListing | undefined,
  signal?: AbortSignal,
): Promise<SearchListing> {
  if (previous === undefined) return head
  let listing = head
  for (const first of head.blocks) {
    const want = previous.blocks.find(b => b.capability === first.capability)?.pages ?? 1
    for (;;) {
      const current = listing.blocks.find(b => b.capability === first.capability)
      if (current === undefined || current.pages >= want) break
      const cursor = current.cursor
      if (cursor === undefined) break
      let response: SearchResponse
      try {
        response = await port.query(
          parsed.query,
          current.capability,
          SEARCH_LISTING_PAGE,
          parsed.filters,
          cursor,
          signal,
        )
      } catch (error) {
        log.warn('replay page failed; keeping what we walked', {
          capability: current.capability,
          page: current.pages + 1,
          err: error instanceof Error ? error.message : String(error),
        })
        break
      }
      if (!response.success) break
      const next = appendPage(listing, current.capability, cursor, pageOf(response))
      if (next === undefined || next === listing) break
      listing = next
    }
  }
  return listing
}

async function fetchListing(ctx: FetchContext<SearchListing>): Promise<SearchListing> {
  const parsed = parseKey(ctx.key)
  if (parsed.capabilities.length === 0) {
    return { mode: 'single', query: parsed.query, blocks: [] }
  }
  const port = await searchPort()
  await port.ready()
  const signal = ctx.signal
  const head = parsed.capabilities.length > 1
    ? await fetchBrowse(port, parsed.capabilities, parsed.query, parsed.filters, signal)
    : await fetchOne(port, parsed.capabilities[0], parsed.query, parsed.filters, signal)
  return await replay(port, head, parsed, ctx.previous, signal)
}


function sameActions(
  a: readonly SearchActionDescriptor[] | undefined,
  b: readonly SearchActionDescriptor[] | undefined,
): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined || a.length !== b.length) return false
  return a.every((action, i) => action.id === b[i].id && action.labelKey === b[i].labelKey)
}

function listingEquals(a: SearchListing, b: SearchListing): boolean {
  if (a === b) return true
  if (a.mode !== b.mode || a.query !== b.query) return false
  if (a.total !== b.total || a.relaxed !== b.relaxed) return false
  if (a.index?.pending !== b.index?.pending || a.index?.stale !== b.index?.stale) return false
  if (!sameActions(a.actions, b.actions)) return false
  if (a.blocks.length !== b.blocks.length) return false
  return a.blocks.every((block, i) => {
    const other = b.blocks[i]
    return block.capability === other.capability
      && block.cursor === other.cursor
      && block.exhausted === other.exhausted
      && block.error === other.error
      && block.pageError === other.pageError
      && block.pages === other.pages
      && block.total === other.total
      && block.relaxed === other.relaxed
      && block.scanning === other.scanning
      && block.partial === other.partial
      && sameActions(block.actions, other.actions)
      && block.rows.length === other.rows.length
      && block.rows.every((row, j) => row.id === other.rows[j].id)
  })
}

const searchListingQuery = createQueryFamily<SearchListing>(
  'search.listing',
  fetchListing,
  { equals: listingEquals },
)


export interface SearchLoadMoreInput {
  key: string
  capability: string
  cursor: string
}

export function searchLoadMoreKey(key: string, capability: string): string {
  return `${key}#${capability}`
}

export const searchLoadMore = createMutation<SearchLoadMoreInput, SearchPage>('search.loadMore', {
  key: ({ key, capability }) => searchLoadMoreKey(key, capability),
  run: async ({ key, capability, cursor }) => {
    const parsed = parseKey(key)
    const port = await searchPort()
    await port.ready()
    const response = await port.query(
      parsed.query,
      capability,
      SEARCH_LISTING_PAGE,
      parsed.filters,
      cursor,
    )
    if (!response.success) throw new Error(response.error ?? 'search failed')
    return pageOf(response)
  },
  settle: (page, { key, capability, cursor }) => {
    searchListingQuery.get(key).patch(prev => appendPage(prev, capability, cursor, page))
  },
  onError: (error, { key, capability }) => {
    searchListingQuery.get(key).patch(prev => markPageError(prev, capability, error.message))
  },
})


const scansInFlight = new Map<string, AbortController>()

function abortScan(id: string): void {
  const controller = scansInFlight.get(id)
  if (controller === undefined) return
  scansInFlight.delete(id)
  controller.abort(new Error('search scan superseded'))
}

function abortScansOtherThan(key: string): void {
  for (const id of [...scansInFlight.keys()]) {
    if (!id.startsWith(`${key}#`)) abortScan(id)
  }
}

export const searchScanBlock = createMutation<{ key: string; capability: string }, SearchPage>(
  'search.scanBlock',
  {
    key: ({ key, capability }) => searchLoadMoreKey(key, capability),
    run: async ({ key, capability }) => {
      const parsed = parseKey(key)
      const id = searchLoadMoreKey(key, capability)
      abortScan(id)
      const controller = new AbortController()
      scansInFlight.set(id, controller)
      try {
        const port = await searchPort()
        await port.ready()
        const response = await port.query(
          parsed.query,
          capability,
          SEARCH_LISTING_PAGE,
          parsed.filters,
          undefined,
          controller.signal,
        )
        if (!response.success) throw new Error(response.error ?? 'search failed')
        return pageOf(response)
      } finally {
        if (scansInFlight.get(id) === controller) scansInFlight.delete(id)
      }
    },
    settle: (page, { key, capability }) => {
      searchListingQuery.get(key).patch(prev => landScan(prev, capability, page))
    },
    onError: (error, { key, capability }) => {
      if (error.name === 'AbortError' || /abort/i.test(error.message)) return
      searchListingQuery.get(key).patch(prev => landScanError(prev, capability, error.message))
    },
  },
)

export const searchInvoke = createMutation<
  { capability: string; actionId: string; items?: readonly SearchItemRef[] },
  void
>('search.invoke', {
  key: ({ capability, actionId }) => `${capability}:${actionId}`,
  run: async ({ capability, actionId, items }) => {
    const port = await searchPort()
    await port.ready()
    const response = await port.invoke(capability, actionId, items)
    if (!response.success) throw new Error(response.error ?? 'search action failed')
  },
})


export function ensureSearchListing(key: string): Promise<void> {
  abortScansOtherThan(key)
  if (parseKey(key).capabilities.length === 0) return Promise.resolve()
  remember(key)
  return searchListingQuery.get(key).ensure()
}

export function refetchSearchListing(key: string): Promise<void> {
  if (parseKey(key).capabilities.length === 0) return Promise.resolve()
  remember(key)
  return searchListingQuery.get(key).refetch()
}

export function useSearchListing(key: string): HeldSnapshot<SearchListing> {
  return useQueryHeld(searchListingQuery.get(key))
}

export function resetSearchListing(): void {
  searchListingQuery.reset()
  searchLoadMore.reset()
  searchScanBlock.reset()
  for (const id of [...scansInFlight.keys()]) abortScan(id)
  recent.length = 0
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetSearchListing()
  })
}
