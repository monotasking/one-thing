import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject, UIEvent } from 'react'
import { rowWindow } from '../../data/files-source'

export interface RowWindowSlice<T> {
  bodyRef: RefObject<HTMLDivElement | null>
  onScroll: (event: UIEvent<HTMLDivElement>) => void
  shown: readonly T[]
  padTop: number
  padBottom: number
}

export function useRowWindow<T>(rows: readonly T[]): RowWindowSlice<T> {
  const bodyRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportH, setViewportH] = useState(0)

  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const measure = () => setViewportH(el.clientHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop)
    setViewportH(event.currentTarget.clientHeight)
  }, [])

  const win = rowWindow(rows.length, scrollTop, viewportH)
  return {
    bodyRef,
    onScroll,
    shown: rows.slice(win.start, win.end),
    padTop: win.padTop,
    padBottom: win.padBottom,
  }
}
