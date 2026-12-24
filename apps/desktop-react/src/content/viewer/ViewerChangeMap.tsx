import { useEffect, useState } from 'react'
import type { RefObject } from 'react'
import { ChangeMap } from '../code/ChangeMap'
import { toneOf } from '../compare/compare-layout'
import type { ViewerChanges } from './useViewerChanges'

interface Seen {
  readonly from: number
  readonly size: number
}

const seenIn = ({ scrollTop, clientHeight, scrollHeight }: HTMLElement): Seen | null =>
  scrollHeight > clientHeight ? { from: scrollTop / scrollHeight, size: clientHeight / scrollHeight } : null

export function ViewerChangeMap({ changes, scrollerRef }: { changes: ViewerChanges; scrollerRef: RefObject<HTMLElement | null> }) {
  const [seen, setSeen] = useState<Seen | null>(null)
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const update = () => setSeen(seenIn(scroller))
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [scrollerRef, changes.lines])
  return (
    <ChangeMap
      marks={changes.edits.map((edit) => ({ at: edit.newAt, count: edit.newCount, tone: toneOf(edit) }))}
      rows={changes.lines}
      seen={seen}
      onPoint={(ratio) => {
        const scroller = scrollerRef.current
        if (scroller) scroller.scrollTop = ratio * scroller.scrollHeight - scroller.clientHeight / 2
      }}
    />
  )
}
