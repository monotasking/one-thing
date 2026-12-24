import { useMemo } from 'react'
import type { RefObject } from 'react'
import type { ScrollMemory } from '../../ui/scroll-memory'
import { useScrollMemory } from '../../ui/scroll-memory'
import { useViewerSource } from '../../data/viewer-source'

export function useViewerScroll(bodyRef: RefObject<HTMLElement | null>, path: string): ScrollMemory {
  const setScrollTop = useViewerSource((st) => st.setScrollTop)

  const ports = useMemo(
    () => ({
      read: (key: string) => useViewerSource.getState().scrolls[key],
      write: setScrollTop,
    }),
    [setScrollTop],
  )
  return useScrollMemory(bodyRef, path, ports)
}
