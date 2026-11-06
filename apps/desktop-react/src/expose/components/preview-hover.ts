import { useCallback, useEffect, useRef, useState } from 'react'
import { PREVIEW_LEAVE_GRACE_MS, PREVIEW_REOPEN_QUIET_MS } from '../../components/motion'
import { useSessionSidebarUi } from '../sidebar-store'
import { PREVIEW_DELAY_MS } from './SessionPreview'

export interface PreviewHover {
  readonly anchor: DOMRect | null
  readonly onHoverStart: (rect: DOMRect) => void
  readonly onHoverEnd: () => void
  readonly onPreviewEnter: () => void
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
      if (Date.now() < quietUntil.current) return
      cancel()
      timer.current = setTimeout(() => setAnchor(rect), PREVIEW_DELAY_MS)
    },
    [cancel],
  )
  const onHoverEnd = useCallback(() => {
    cancel()
    timer.current = setTimeout(() => setAnchor(null), PREVIEW_LEAVE_GRACE_MS)
  }, [cancel])
  const closeToken = useSessionSidebarUi((st) => st.previewCloseToken)
  useEffect(() => {
    quietUntil.current = Date.now() + PREVIEW_REOPEN_QUIET_MS
    cancel()
    setAnchor(null)
  }, [active, closeToken, cancel])
  useEffect(() => cancel, [cancel])
  return { anchor, onHoverStart, onHoverEnd, onPreviewEnter: cancel }
}
