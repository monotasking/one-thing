import { applyScrollAnchor, measureScrollAnchor, type ScrollAnchor } from '../../data/session-view-state'
import type { SeatGeometry } from '../seat'
import type { GeometryCause, GeometryZone } from './types'

export interface ScrollPort {
  readonly top: number
  readonly lastTop: number | undefined
  measure(): ViewportMetrics | undefined
  stickToBottom(cause: GeometryCause): void
  gapNow(): number
  clientHeight(): number
  columnHeight(): number
  zoneOf(rect: { top: number; bottom: number }): GeometryZone
  setTop(top: number, cause: GeometryCause, options?: SetTopOptions): void
  noteScrolled(): { previousTop: number | undefined; top: number }
  summarizeResize(entries: readonly ResizeObserverEntry[]): ResizeBatch | undefined
  measureSeat(): SeatGeometry | undefined
  sendLineTarget(): number | undefined
  lastUserRect(): { top: number; bottom: number } | undefined
  viewportRect(): { top: number; bottom: number }
  pickFoldAnchor(): AnchoredElement | undefined
  writePadHeight(px: number): boolean
  topInset(): number
  lineHeight(): number
  hasLayout(): boolean
  measureAnchor(): ScrollAnchor | undefined
  applyAnchor(anchor: ScrollAnchor): boolean
}

export interface SetTopOptions {
  readonly behavior?: ScrollBehavior
}

export interface ViewportMetrics {
  readonly scrollTop: number
  readonly scrollHeight: number
  readonly clientHeight: number
  readonly gap: number
}

export interface AnchoredElement {
  alive(): boolean
  top(): number
}

export interface ResizeBatch {
  readonly containerChanged: boolean
  readonly columnHeights: readonly number[]
}


const SEAT_ATTR = 'data-seat'

const TAIL_ATTR = 'data-tail-spacer'

const SEAT_SCAN = 7

const FOLD_ANCHOR_DEPTH = 4

function firstVisibleChild(node: Element, top: number): HTMLElement | undefined {
  const kids = node.children
  let lo = 0
  let hi = kids.length - 1
  let found: HTMLElement | undefined
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const el = kids[mid]
    if (!(el instanceof HTMLElement)) return undefined
    if (el.getBoundingClientRect().bottom > top + 1) {
      found = el
      hi = mid - 1
    } else lo = mid + 1
  }
  if (!found || found.hasAttribute(SEAT_ATTR) || found.hasAttribute(TAIL_ATTR)) return undefined
  return found
}

function lastUserRow(column: HTMLElement): HTMLElement | undefined {
  const kids = column.children
  for (let i = kids.length - 1; i >= 0 && i >= kids.length - SEAT_SCAN; i -= 1) {
    const node = kids[i]
    if (node.getAttribute('data-role') === 'user' && node instanceof HTMLElement) return node
  }
  return undefined
}


export class DomScrollPort implements ScrollPort {
  readonly #scroll: () => HTMLElement | null
  readonly #pad: () => HTMLElement | null
  #lastTop: number | undefined = undefined

  constructor(scroll: () => HTMLElement | null, pad: () => HTMLElement | null) {
    this.#scroll = scroll
    this.#pad = pad
  }

  #column(): HTMLElement | undefined {
    const el = this.#scroll()
    const column = el?.firstElementChild
    return column instanceof HTMLElement ? column : undefined
  }

  get top(): number {
    return this.#scroll()?.scrollTop ?? 0
  }

  get lastTop(): number | undefined {
    return this.#lastTop
  }

  measure(): ViewportMetrics | undefined {
    const el = this.#scroll()
    if (!el) return undefined
    const clientHeight = el.clientHeight
    if (clientHeight === 0) return undefined
    const scrollHeight = el.scrollHeight
    const scrollTop = el.scrollTop
    return { scrollTop, scrollHeight, clientHeight, gap: scrollHeight - clientHeight - scrollTop }
  }

  gapNow(): number {
    const el = this.#scroll()
    if (!el) return 0
    return el.scrollHeight - el.clientHeight - el.scrollTop
  }

  clientHeight(): number {
    return this.#scroll()?.clientHeight ?? 0
  }

  columnHeight(): number {
    return this.#column()?.getBoundingClientRect().height ?? 0
  }

  zoneOf(rect: { top: number; bottom: number }): GeometryZone {
    const view = this.viewportRect()
    if (rect.bottom <= view.top) return 'above'
    if (rect.top >= view.bottom) return 'below'
    return 'inside'
  }

  setTop(top: number, _cause: GeometryCause, options?: SetTopOptions): void {
    const el = this.#scroll()
    if (!el) return
    if (el.clientHeight === 0) return
    this.#write(el, top, options?.behavior)
  }

  stickToBottom(_cause: GeometryCause): void {
    const el = this.#scroll()
    if (!el) return
    if (el.clientHeight === 0) return
    this.#write(el, el.scrollHeight)
  }

  #write(el: HTMLElement, top: number, behavior?: ScrollBehavior): void {
    if (behavior === 'smooth' && typeof el.scrollTo === 'function') el.scrollTo({ top, behavior })
    else el.scrollTop = top
    this.#lastTop = el.scrollTop
  }

  noteScrolled(): { previousTop: number | undefined; top: number } {
    const el = this.#scroll()
    const top = el?.scrollTop ?? 0
    const previousTop = this.#lastTop
    this.#lastTop = top
    return { previousTop, top }
  }

  summarizeResize(entries: readonly ResizeObserverEntry[]): ResizeBatch | undefined {
    const el = this.#scroll()
    if (!el) return undefined
    if (el.clientHeight === 0) return undefined
    const column = this.#column()
    const columnHeights: number[] = []
    let containerChanged = false
    for (const entry of entries) {
      if (entry.target === el) {
        containerChanged = true
        continue
      }
      columnHeights.push(entry.contentRect.height || (column?.getBoundingClientRect().height ?? 0))
    }
    return { containerChanged, columnHeights }
  }

  measureSeat(): SeatGeometry | undefined {
    const el = this.#scroll()
    const column = this.#column()
    if (!el || !column) return undefined
    const kids = column.children
    let user: HTMLElement | undefined
    let last: Element | undefined
    let seat: Element | undefined
    let tail: Element | undefined
    for (let i = kids.length - 1; i >= 0 && i >= kids.length - SEAT_SCAN; i -= 1) {
      const node = kids[i]
      if (node.hasAttribute(TAIL_ATTR)) {
        tail = node
        continue
      }
      if (node.hasAttribute(SEAT_ATTR)) {
        seat = node
        continue
      }
      if (!last) last = node
      if (node.getAttribute('data-role') === 'user' && node instanceof HTMLElement) {
        user = node
        break
      }
    }
    if (!user || !last) return undefined
    const style = getComputedStyle(el)
    const px = (value: string) => Number.parseFloat(value)
    const userRect = user.getBoundingClientRect()
    const lastBottom = last.getBoundingClientRect().bottom
    const belowSeat = tail
      ? Math.max(
          0,
          tail.getBoundingClientRect().bottom
            - lastBottom
            - (seat ? seat.getBoundingClientRect().height : 0),
        )
      : 0
    return {
      viewportHeight: el.clientHeight,
      sendLine: px(style.getPropertyValue('--send-line')),
      reserveBelow: px(style.paddingBlockEnd) + belowSeat,
      lineHeight: px(style.getPropertyValue('--pr-fs')) * px(style.getPropertyValue('--pr-lh')),
      userHeight: userRect.height,
      tailHeight: lastBottom - userRect.top,
    }
  }

  sendLineTarget(): number | undefined {
    const el = this.#scroll()
    const column = this.#column()
    if (!el || !column) return undefined
    const user = lastUserRow(column)
    if (!user) return undefined
    const sendLine = Number.parseFloat(getComputedStyle(el).getPropertyValue('--send-line')) || 0
    const top = user.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
    return Math.max(0, Math.min(top - sendLine, el.scrollHeight - el.clientHeight))
  }

  lastUserRect(): { top: number; bottom: number } | undefined {
    const column = this.#column()
    if (!column) return undefined
    const user = lastUserRow(column)
    if (!user) return undefined
    const rect = user.getBoundingClientRect()
    return { top: rect.top, bottom: rect.bottom }
  }

  viewportRect(): { top: number; bottom: number } {
    const el = this.#scroll()
    if (!el) return { top: 0, bottom: 0 }
    const rect = el.getBoundingClientRect()
    return { top: rect.top, bottom: rect.bottom }
  }

  pickFoldAnchor(): AnchoredElement | undefined {
    const el = this.#scroll()
    const column = this.#column()
    if (!el || !column) return undefined
    const top = el.getBoundingClientRect().top
    let anchor: HTMLElement | undefined
    let cursor: Element = column
    for (let depth = 0; depth < FOLD_ANCHOR_DEPTH; depth += 1) {
      const next = firstVisibleChild(cursor, top)
      if (!next) break
      anchor = next
      if (next.getBoundingClientRect().top >= top - 1) break
      cursor = next
    }
    if (!anchor) return undefined
    const node = anchor
    return { alive: () => node.isConnected, top: () => node.getBoundingClientRect().top }
  }

  writePadHeight(px: number): boolean {
    const pad = this.#pad()
    if (!pad) return false
    pad.style.height = `${px}px`
    return true
  }

  topInset(): number {
    const el = this.#scroll()
    if (!el) return 0
    return Number.parseFloat(getComputedStyle(el).paddingBlockStart) || 0
  }

  lineHeight(): number {
    const el = this.#scroll()
    if (!el) return 0
    const style = getComputedStyle(el)
    const px = (name: string) => Number.parseFloat(style.getPropertyValue(name))
    return px('--pr-fs') * px('--pr-lh') || 0
  }

  hasLayout(): boolean {
    const el = this.#scroll()
    return !!el && el.clientHeight > 0
  }

  measureAnchor(): ScrollAnchor | undefined {
    const el = this.#scroll()
    return el ? measureScrollAnchor(el) : undefined
  }

  applyAnchor(anchor: ScrollAnchor): boolean {
    const el = this.#scroll()
    if (!el) return false
    return applyScrollAnchor(el, anchor, (top) => this.setTop(top, 'restore'))
  }
}


export interface FakeGeometry {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  columnHeight: number
}

export class FakeScrollPort implements ScrollPort {
  geometry: FakeGeometry
  readonly writes: { top: number; cause: GeometryCause; behavior?: ScrollBehavior }[] = []
  padHeights: number[] | undefined = []
  seat: SeatGeometry | undefined = undefined
  target: number | undefined = undefined
  foldAnchor: AnchoredElement | undefined = undefined
  anchor: ScrollAnchor | undefined = undefined
  applyTo: number | undefined = undefined
  applyAnswer = true
  userRect: { top: number; bottom: number } | undefined = undefined
  inset = 0
  line = 0
  #lastTop: number | undefined = undefined

  constructor(geometry?: Partial<FakeGeometry>) {
    this.geometry = { scrollTop: 0, scrollHeight: 1000, clientHeight: 300, columnHeight: 1000, ...geometry }
  }

  get top(): number {
    return this.geometry.scrollTop
  }

  get lastTop(): number | undefined {
    return this.#lastTop
  }

  measure(): ViewportMetrics | undefined {
    const g = this.geometry
    if (g.clientHeight === 0) return undefined
    return {
      scrollTop: g.scrollTop,
      scrollHeight: g.scrollHeight,
      clientHeight: g.clientHeight,
      gap: g.scrollHeight - g.clientHeight - g.scrollTop,
    }
  }

  gapNow(): number {
    const g = this.geometry
    return g.scrollHeight - g.clientHeight - g.scrollTop
  }

  clientHeight(): number {
    return this.geometry.clientHeight
  }

  columnHeight(): number {
    return this.geometry.columnHeight
  }

  zoneOf(rect: { top: number; bottom: number }): GeometryZone {
    const view = this.viewportRect()
    if (rect.bottom <= view.top) return 'above'
    if (rect.top >= view.bottom) return 'below'
    return 'inside'
  }

  setTop(top: number, cause: GeometryCause, options?: SetTopOptions): void {
    if (this.geometry.clientHeight === 0) return
    const landed = Math.max(0, Math.min(top, this.geometry.scrollHeight - this.geometry.clientHeight))
    const from = this.geometry.scrollTop
    this.geometry.scrollTop = landed
    this.writes.push({ top: landed, cause, ...(options?.behavior ? { behavior: options.behavior } : {}) })
    this.#lastTop = options?.behavior === 'smooth' ? from : landed
  }

  stickToBottom(cause: GeometryCause): void {
    this.setTop(this.geometry.scrollHeight, cause)
  }

  scrollTo(top: number): void {
    this.geometry.scrollTop = top
  }

  noteScrolled(): { previousTop: number | undefined; top: number } {
    const previousTop = this.#lastTop
    this.#lastTop = this.geometry.scrollTop
    return { previousTop, top: this.geometry.scrollTop }
  }

  summarizeResize(entries: readonly { target?: unknown; contentRect: { height: number } }[]): ResizeBatch | undefined {
    if (this.geometry.clientHeight === 0) return undefined
    const columnHeights: number[] = []
    let containerChanged = false
    for (const entry of entries) {
      if (entry.target === 'container') containerChanged = true
      else columnHeights.push(entry.contentRect.height || this.geometry.columnHeight)
    }
    return { containerChanged, columnHeights }
  }

  measureSeat(): SeatGeometry | undefined {
    return this.seat
  }

  sendLineTarget(): number | undefined {
    return this.target
  }

  lastUserRect(): { top: number; bottom: number } | undefined {
    return this.userRect
  }

  viewportRect(): { top: number; bottom: number } {
    return { top: 0, bottom: this.geometry.clientHeight }
  }

  pickFoldAnchor(): AnchoredElement | undefined {
    return this.foldAnchor
  }

  writePadHeight(px: number): boolean {
    if (!this.padHeights) return false
    this.padHeights.push(px)
    return true
  }

  topInset(): number {
    return this.inset
  }

  lineHeight(): number {
    return this.line
  }

  hasLayout(): boolean {
    return this.geometry.clientHeight > 0
  }

  measureAnchor(): ScrollAnchor | undefined {
    return this.anchor
  }

  applyAnchor(_anchor: ScrollAnchor): boolean {
    if (this.applyTo !== undefined) this.setTop(this.applyTo, 'restore')
    return this.applyAnswer
  }
}
