import type { FetchedPage } from './capability-web-fetch.js'

export const PART_LIMIT_BYTES = 28 * 1024
export const SHELF_KEEP_MS = 15 * 60 * 1000
export const SHELF_LIMIT_PAGES = 20

export interface PagedPage {
  readonly page: FetchedPage
  readonly parts: readonly string[]
}

export function partsOf(text: string, limitBytes = PART_LIMIT_BYTES): readonly string[] {
  const parts: string[] = []
  let current = ''
  let size = 0
  for (const piece of text.match(/[^\n]*\n|[^\n]+$/g)?.flatMap((line) => shortPieces(line, limitBytes)) ?? []) {
    const bytes = Buffer.byteLength(piece)
    if (size + bytes > limitBytes) {
      parts.push(current)
      current = ''
      size = 0
    }
    current += piece
    size += bytes
  }
  return current === '' && parts.length > 0 ? parts : [...parts, current]
}

function shortPieces(line: string, limitBytes: number): readonly string[] {
  if (Buffer.byteLength(line) <= limitBytes) return [line]
  const pieces: string[] = []
  let piece = ''
  let size = 0
  for (const char of line) {
    const bytes = Buffer.byteLength(char)
    if (size + bytes > limitBytes) {
      pieces.push(piece)
      piece = ''
      size = 0
    }
    piece += char
    size += bytes
  }
  return [...pieces, piece]
}

export class PageShelf {
  private readonly pages = new Map<string, { readonly paged: PagedPage; readonly keptAt: number }>()

  constructor(private readonly now: () => number) {}

  put(sessionId: string, url: string, page: FetchedPage): PagedPage {
    const paged = { page, parts: partsOf(page.markdown) }
    const key = shelfKey(sessionId, url)
    this.pages.delete(key)
    this.pages.set(key, { paged, keptAt: this.now() })
    for (const [oldest] of this.pages) {
      if (this.pages.size <= SHELF_LIMIT_PAGES) break
      this.pages.delete(oldest)
    }
    return paged
  }

  find(sessionId: string, url: string): PagedPage | null {
    const kept = this.pages.get(shelfKey(sessionId, url))
    return kept !== undefined && this.now() - kept.keptAt < SHELF_KEEP_MS ? kept.paged : null
  }
}

function shelfKey(sessionId: string, url: string): string {
  return `${sessionId}\n${url}`
}
