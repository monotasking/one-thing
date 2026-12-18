import type { HandleExtent, HandleItem, HandleRow, HandleSource } from './handle-source.js'

export interface PageRequest {
  readonly offset: number | null
  readonly limit: number | null
  readonly readThrough: number | null
  readonly budgetBytes: number
}

export interface PagedItem extends HandleItem {
  readonly fullBytes: number | null
}

export type HandlePage =
  | { readonly kind: 'gone' }
  | { readonly kind: 'nothing'; readonly extent: HandleExtent; readonly from: number; readonly skipped: number }
  | {
    readonly kind: 'items'
    readonly extent: HandleExtent
    readonly items: readonly PagedItem[]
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

function fitted(items: readonly HandleItem[], budgetBytes: number): PagedItem[] {
  const kept: PagedItem[] = []
  let used = 0
  for (const item of items) {
    const bytes = Buffer.byteLength(item.text, 'utf8') + 1
    if (used + bytes <= budgetBytes) {
      kept.push({ ...item, fullBytes: null })
      used += bytes
      continue
    }
    if (kept.length === 0) kept.push({ number: item.number, text: clipBytes(item.text, budgetBytes), fullBytes: bytes - 1 })
    break
  }
  return kept
}

function clipBytes(text: string, bytes: number): string {
  return Buffer.from(text, 'utf8').subarray(0, bytes).toString('utf8').replace(/�+$/, '')
}
