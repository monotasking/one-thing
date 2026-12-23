import type { HandleExtent, HandleItem, HandleRow, HandleSource } from './handle-source.js'

export interface PageRequest {
  readonly offset: number | null
  readonly limit: number | null
  readonly readThrough: number | null
  readonly budgetBytes: number
}

export type HandlePage =
  | { readonly kind: 'gone' }
  | { readonly kind: 'nothing'; readonly extent: HandleExtent; readonly from: number; readonly skipped: number }
  | {
    readonly kind: 'items'
    readonly extent: HandleExtent
    readonly items: readonly HandleItem[]
    readonly skipped: number
    readonly through: number | null
  }

export async function readPage(source: HandleSource, row: HandleRow, request: PageRequest): Promise<HandlePage> {
  const extent = await source.extent(row)
  if (extent === null) return { kind: 'gone' }
  const wanted = startOf(extent, request)
  const from = Math.max(wanted, extent.first)
  const skipped = from - wanted
  if (from > extent.last) return { kind: 'nothing', extent, from, skipped }
  const limit = request.limit ?? source.defaultLimit
  const items = fitted(await source.read(row, from, Math.min(limit, extent.last - from + 1)), request.budgetBytes)
  if (items.length === 0) return { kind: 'nothing', extent, from, skipped }
  return { kind: 'items', extent, items, skipped, through: request.offset === null ? items[items.length - 1].number : null }
}

function startOf(extent: HandleExtent, request: PageRequest): number {
  if (request.offset === null) return request.readThrough === null ? extent.first : request.readThrough + 1
  return request.offset < 0 ? extent.last + request.offset + 1 : request.offset
}

function fitted(items: readonly HandleItem[], budgetBytes: number): HandleItem[] {
  const kept: HandleItem[] = []
  let used = 0
  for (const item of items) {
    used += Buffer.byteLength(item.text, 'utf8') + 1
    if (kept.length > 0 && used > budgetBytes) break
    kept.push(item)
  }
  return kept
}
