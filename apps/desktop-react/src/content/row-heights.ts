import type { RefCallback } from 'react'
import { HeightBook } from '../ui/flip-height'


export class RowHeightBook {
  #width: number | undefined = undefined
  readonly #heights = new Map<string, number>()

  heightOf(rowId: string): number | undefined {
    return this.#heights.get(rowId)
  }

  record(rowId: string, height: number, width: number): void {
    if (!(height > 0) || !(width > 0) || !Number.isFinite(height) || !Number.isFinite(width)) return
    if (this.#width === undefined || Math.abs(width - this.#width) > 0.5) {
      this.#heights.clear()
      this.#width = width
    }
    this.#heights.set(rowId, height)
  }

  get width(): number | undefined {
    return this.#width
  }

  get size(): number {
    return this.#heights.size
  }
}

export const ROW_HEIGHT_BOOKS_LIMIT = 32

const BOOKS = new Map<string, RowHeightBook>()

export function rowHeightsOf(sessionId: string): RowHeightBook {
  let book = BOOKS.get(sessionId)
  if (book) BOOKS.delete(sessionId)
  else book = new RowHeightBook()
  BOOKS.set(sessionId, book)
  while (BOOKS.size > ROW_HEIGHT_BOOKS_LIMIT) {
    const oldest = BOOKS.keys().next().value
    if (oldest === undefined) break
    BOOKS.delete(oldest)
  }
  return book
}

export function resetRowHeights(): void {
  BOOKS.clear()
}

export function rowHeightBookCount(): number {
  return BOOKS.size
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => resetRowHeights())
}

export type RowHeightSink = (rowId: string, height: number, width: number) => void

export class RowHeightObserver {
  readonly #book: RowHeightBook
  readonly #sink: RowHeightSink | undefined
  readonly #heights: HeightBook
  readonly #ids = new Map<Element, string>()
  readonly #skipped = new Map<Element, boolean>()
  readonly #refs = new Map<string, RefCallback<HTMLElement>>()
  readonly #seeded = new Map<string, number | undefined>()
  #width = 0
  #root: HTMLElement | undefined = undefined

  constructor(book: RowHeightBook, sink?: RowHeightSink) {
    this.#book = book
    this.#sink = sink
    this.#heights = new HeightBook((el, height, width) => this.#onReport(el, height, width))
  }

  heightAtMount(rowId: string): number | undefined {
    if (this.#seeded.has(rowId)) return this.#seeded.get(rowId)
    const height = this.#book.heightOf(rowId)
    this.#seeded.set(rowId, height)
    return height
  }

  refFor(rowId: string): RefCallback<HTMLElement> {
    let ref = this.#refs.get(rowId)
    if (!ref) {
      ref = (el) => {
        if (!el) return
        this.#ids.set(el, rowId)
        this.#heights.observe(el)
        return () => {
          this.#ids.delete(el)
          this.#skipped.delete(el)
          this.#heights.unobserve(el)
        }
      }
      this.#refs.set(rowId, ref)
    }
    return ref
  }

  attach(root: HTMLElement): void {
    if (this.#root === root) return
    this.#root?.removeEventListener('contentvisibilityautostatechange', this.#onState, true)
    this.#root = root
    root.addEventListener('contentvisibilityautostatechange', this.#onState, true)
  }

  dispose(): void {
    this.#root?.removeEventListener('contentvisibilityautostatechange', this.#onState, true)
    this.#root = undefined
    this.#heights.reset()
    this.#ids.clear()
    this.#skipped.clear()
  }

  get observed(): number {
    return this.#ids.size
  }

  #onReport(el: Element, height: number, width: number): void {
    this.#width = width
    const rowId = this.#ids.get(el)
    if (rowId === undefined) return
    if (!this.#rendered(el)) return
    this.#commit(rowId, height, width)
  }

  readonly #onState = (event: Event): void => {
    const el = event.target
    if (!(el instanceof Element)) return
    const rowId = this.#ids.get(el)
    if (rowId === undefined) return
    const skipped = (event as Event & { skipped?: unknown }).skipped === true
    this.#skipped.set(el, skipped)
    if (skipped) return
    const height = this.#heights.heightOf(el as HTMLElement)
    if (height > 0 && this.#width > 0) this.#commit(rowId, height, this.#width)
  }

  #rendered(el: Element): boolean {
    const skipped = this.#skipped.get(el)
    if (skipped !== undefined) return !skipped
    return isLastArticle(el)
  }

  #commit(rowId: string, height: number, width: number): void {
    this.#book.record(rowId, height, width)
    this.#sink?.(rowId, height, width)
  }
}

function isLastArticle(el: Element): boolean {
  for (let next = el.nextElementSibling; next; next = next.nextElementSibling) {
    if (next.tagName === el.tagName) return false
  }
  return true
}
