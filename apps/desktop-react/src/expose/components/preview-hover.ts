import { useCallback, useEffect, useRef, useState } from 'react'
import { EXIT_MS_BY_TIER, PREVIEW_DELAY_MS, PREVIEW_LEAVE_GRACE_MS, PREVIEW_REOPEN_QUIET_MS, currentMotionTier } from '../../components/motion'
import { useWorkbenchStore } from '../../workbench/store'
import { useSessionSidebarUi } from '../sidebar-store'

export interface PreviewHover {
  readonly anchor: DOMRect | null
  readonly onHoverStart: (rect: DOMRect) => void
  readonly onHoverEnd: () => void
  readonly onPreviewEnter: () => void
  readonly onPress: () => void
}

export function usePreviewHover(active: boolean): PreviewHover {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const quietUntil = useRef(0)
  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])
  const onHoverStart = useCallback(
    (rect: DOMRect) => {
      if (Date.now() < quietUntil.current || useWorkbenchStore.getState().dragging) return
      cancel()
      timer.current = setTimeout(() => setAnchor(rect), PREVIEW_DELAY_MS)
    },
    [cancel],
  )
  const onHoverEnd = useCallback(() => {
    cancel()
    timer.current = setTimeout(() => setAnchor(null), PREVIEW_LEAVE_GRACE_MS)
  }, [cancel])
  const onPress = useCallback(() => {
    cancel()
    setAnchor(null)
  }, [cancel])
  const dragging = useWorkbenchStore((st) => st.dragging)
  const closeToken = useSessionSidebarUi((st) => st.previewCloseToken)
  useEffect(() => {
    quietUntil.current = Date.now() + PREVIEW_REOPEN_QUIET_MS
    cancel()
    setAnchor(null)
  }, [active, closeToken, dragging, cancel])
  useEffect(() => cancel, [cancel])
  return { anchor, onHoverStart, onHoverEnd, onPreviewEnter: cancel, onPress }
}

export interface PreviewAnchor {
  readonly anchor: DOMRect | null
  readonly closing: boolean
}

export function usePreviewAnchor(anchor: DOMRect | null): PreviewAnchor {
  const [scrolledAway, setScrolledAway] = useState<DOMRect | null>(null)
  const live = anchor !== null && anchor !== scrolledAway ? anchor : null
  const [held, setHeld] = useState(live)
  const dragging = useWorkbenchStore((st) => st.dragging)

  useEffect(() => {
    if (live !== null) {
      setHeld(live)
      return
    }
    const timer = setTimeout(() => setHeld(null), EXIT_MS_BY_TIER[currentMotionTier()])
    return () => clearTimeout(timer)
  }, [live])

  useEffect(() => {
    if (!anchor) return
    const hide = () => setScrolledAway(anchor)
    window.addEventListener('scroll', hide, { capture: true, passive: true })
    return () => window.removeEventListener('scroll', hide, { capture: true })
  }, [anchor])

  if (dragging) return { anchor: null, closing: false }
  return { anchor: live ?? held, closing: live === null }
}
