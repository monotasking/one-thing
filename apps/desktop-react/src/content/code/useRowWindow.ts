import { useCallback, useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'
import { flushSync } from 'react-dom'
import { virtualRange } from '../../ui/virtual-range'
import type { VirtualRange } from '../../ui/virtual-range'

const FALLBACK_LINE_HEIGHT = 22

export function lineHeightOf(element: Element | null): number {
  const height = element ? Number.parseFloat(getComputedStyle(element).lineHeight) : Number.NaN
  return height > 0 ? height : FALLBACK_LINE_HEIGHT
}

export const codeScrollerOf = (element: Element | null): HTMLElement | null => element?.closest<HTMLElement>('[data-code-scroller]') ?? null

export function useRowWindow(count: number, rows: RefObject<HTMLElement | null>, whole: boolean): VirtualRange {
  const [range, setRange] = useState<VirtualRange>(() => virtualRange(count, FALLBACK_LINE_HEIGHT, 0, 0))

  const measure = useCallback(() => {
    const view = codeScrollerOf(rows.current)
    if (!view) return null
    return virtualRange(count, lineHeightOf(rows.current), view.scrollTop, view.clientHeight)
  }, [count, rows])

  useLayoutEffect(() => {
    const view = codeScrollerOf(rows.current)
    if (whole || !view) return
    const show = () => {
      const next = measure()
      if (next) setRange((shown) => (shown.start === next.start && shown.end === next.end ? shown : next))
    }
    const showBeforePaint = () => flushSync(show)
    show()
    view.addEventListener('scroll', showBeforePaint, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(show)
    observer?.observe(view)
    return () => {
      view.removeEventListener('scroll', showBeforePaint)
      observer?.disconnect()
    }
  }, [measure, rows, whole])

  return whole ? { start: 0, end: count } : { start: Math.min(range.start, count), end: Math.min(range.end, count) }
}
