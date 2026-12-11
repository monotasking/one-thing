import { useEffect, useMemo } from 'react'
import type { RefObject } from 'react'
import type { ScrollMemory } from '../../ui/scroll-memory'
import { useScrollMemory } from '../../ui/scroll-memory'
import { useViewerSource } from '../../data/viewer-source'

export interface ViewerScrollContext {
  currentLine: number | undefined
  path: string
}

export type ViewerScroll = ScrollMemory

export function useViewerScroll(
  bodyRef: RefObject<HTMLElement | null>,
  { currentLine, path }: ViewerScrollContext,
): ViewerScroll {
  const setScrollTop = useViewerSource((st) => st.setScrollTop)

  useEffect(() => {
    if (!currentLine) return
    const body = bodyRef.current
    const el = body?.querySelector(`[data-line="${currentLine}"]`)
    const left = body?.scrollLeft
    el?.scrollIntoView({ block: 'center' })
    if (body && left !== undefined) body.scrollLeft = left
  }, [bodyRef, currentLine, path])

  const ports = useMemo(
    () => ({
      read: (key: string) => useViewerSource.getState().scrolls[key],
      write: setScrollTop,
    }),
    [setScrollTop],
  )
  return useScrollMemory(bodyRef, path, ports)
}
