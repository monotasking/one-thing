export interface VirtualRange {
  readonly start: number
  readonly end: number
}

export const VIRTUAL_BUFFER_ROWS = 12

export function virtualRange(count: number, rowHeight: number, scrollTop: number, viewport: number): VirtualRange {
  if (count === 0) return { start: 0, end: 0 }
  if (viewport <= 0) return { start: 0, end: Math.min(count, VIRTUAL_BUFFER_ROWS * 4) }
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight)
  const start = Math.min(Math.max(0, first - VIRTUAL_BUFFER_ROWS), Math.max(0, count - 1))
  return { start, end: Math.min(count, first + Math.ceil(viewport / rowHeight) + 1 + VIRTUAL_BUFFER_ROWS) }
}

export function scrollToShow(index: number, rowHeight: number, scrollTop: number, viewport: number): number | null {
  const top = index * rowHeight
  if (top < scrollTop) return top
  if (top + rowHeight > scrollTop + viewport) return top + rowHeight - viewport
  return null
}
