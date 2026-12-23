import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { EXPAND_HOLD_MS, currentMotionTier, followReturnMs, sendLandMs } from '../../components/motion'
import { FOLLOW_PINNED, type FollowState } from '../follow'
import type { GeometryJump, GeometryReport, UserToggle } from '../geometry-report'
import { usePanelVisibility } from '../visibility'
import { getLogger } from '../../services/log'
import { ViewportAnchor } from './anchor'
import { GeometryLedger } from './geometry-ledger'
import { registerGeometryPort } from './geometry-port'
import type { ScrollPort } from './scroll-port'

export const FOLD_HOLD_SLACK_MS = 40

const geometryLog = getLogger('chat.geometry')

export function useViewportAnchor(options: {
  scrollRef: RefObject<HTMLDivElement | null> | undefined
  port: ScrollPort
  sessionId: string
  messageCount: number
  sentTick: number
  lastDeltaAt: number | undefined
  activeMessageId: string | undefined
  retryingId: string | undefined
  tailMessageId: string | undefined
  onScroll: (() => void) | undefined
}): {
  follow: FollowState
  jumpToBottom: () => void
  returnToReading: () => void
  forgetReading: () => void
  onScrollWithFollow: () => void
  report: GeometryReport
  seatActive: boolean
  noteRowHeight: (rowId: string, height: number, width: number) => void
} {
  const {
    scrollRef, port, sessionId, messageCount, sentTick, lastDeltaAt, activeMessageId, retryingId, tailMessageId, onScroll,
  } = options

  const [follow, setFollow] = useState<FollowState>(FOLLOW_PINNED)

  const anchorRef = useRef<ViewportAnchor | undefined>(undefined)
  if (!anchorRef.current) {
    anchorRef.current = new ViewportAnchor(port, {
      onFollowChange: setFollow,
      expandHoldMs: EXPAND_HOLD_MS,
      foldSlackMs: FOLD_HOLD_SLACK_MS,
      slideDurationOf: (distance) => (currentMotionTier() === 'none' ? 0 : sendLandMs(distance)),
      returnMs: followReturnMs,
      ledger: import.meta.env.DEV
        ? new GeometryLedger((msg, fields) => geometryLog.warn(msg, fields))
        : undefined,
    })
  }
  const anchor = anchorRef.current

  const messageCountRef = useRef(0)
  messageCountRef.current = messageCount

  const sentBaseRef = useRef<{ sid: string; tick: number } | undefined>(undefined)
  if (!sentBaseRef.current || sentBaseRef.current.sid !== sessionId) {
    sentBaseRef.current = { sid: sessionId, tick: sentTick }
  }
  const seatActive = sentTick !== sentBaseRef.current.tick
  anchor.seatActive = seatActive
  anchor.setRowFacts(activeMessageId, tailMessageId, activeMessageId !== undefined || retryingId !== undefined)

  useEffect(() => {
    if (seatActive) return
    anchor.retireSeat()
  }, [seatActive, sessionId, anchor])

  useLayoutEffect(() => {
    const el = scrollRef?.current
    anchor.enter(sessionId, { hasElement: !!el, hasMessages: messageCountRef.current > 0 })
    return () => anchor.leave(sessionId, !!el)
  }, [sessionId, scrollRef, anchor])

  useLayoutEffect(() => {
    const el = scrollRef?.current
    if (!el || typeof ResizeObserver !== 'function') return
    const column = el.firstElementChild
    if (!column) return
    anchor.beginObserving()
    const observer = new ResizeObserver((entries) => {
      const batch = port.summarizeResize(entries)
      if (!batch) return
      anchor.onResize(batch, sessionId)
    })
    observer.observe(column)
    observer.observe(el)
    return () => observer.disconnect()
  }, [scrollRef, port, anchor, sessionId, seatActive])

  const seenRetryRef = useRef(retryingId)
  useLayoutEffect(() => {
    const was = seenRetryRef.current
    if (retryingId === was) return
    seenRetryRef.current = retryingId
    if (was === undefined || retryingId !== undefined) return
    anchor.landOnRetry()
  }, [retryingId, anchor])

  const seenTick = useRef(sentTick)
  useLayoutEffect(() => {
    if (!seatActive) {
      seenTick.current = sentTick
      return
    }
    if (sentTick === seenTick.current) return
    seenTick.current = sentTick
    anchor.dispatch({ type: 'sent' })
    anchor.landOnSendLine()
  }, [sentTick, seatActive, anchor])

  useEffect(() => () => anchor.cancelLanding(), [anchor, sessionId])
  useEffect(() => () => anchor.dispose(), [anchor])

  const seenDeltaAt = useRef(lastDeltaAt)
  useEffect(() => {
    if (lastDeltaAt === seenDeltaAt.current) return
    seenDeltaAt.current = lastDeltaAt
    if (activeMessageId === undefined) return
    anchor.dispatch({ type: 'reply' })
  }, [lastDeltaAt, activeMessageId, anchor])

  const seenActiveRef = useRef(activeMessageId)
  useLayoutEffect(() => {
    const ended = seenActiveRef.current !== undefined && activeMessageId === undefined
    seenActiveRef.current = activeMessageId
    if (!ended) return
    anchor.noteSettle()
    anchor.syncSeatOnSettle()
  }, [activeMessageId, anchor])

  useLayoutEffect(() => {
    if (!seatActive || !anchor.pad.landed) return
    if ((anchor.pad.written ?? 0) <= 0) return
    anchor.syncSeatSameFrame()
  })

  const jumpToBottom = useCallback(() => anchor.jumpToBottom(), [anchor])
  const returnToReading = useCallback(() => anchor.returnToReading(), [anchor])
  const forgetReading = useCallback(() => anchor.forgetReading(), [anchor])
  const noteRowHeight = useCallback(
    (rowId: string, height: number, width: number) => anchor.noteRowHeight(rowId, height, width),
    [anchor],
  )
  const toggle = useCallback((change: UserToggle) => {
    const el = change.el
    let block
    if (el) {
      const rect = el.getBoundingClientRect()
      block = {
        height: change.height ?? rect.height,
        top: rect.top,
        anchor: { alive: () => el.isConnected, top: () => el.getBoundingClientRect().top },
      }
    }
    anchor.reportUserToggle({ open: change.open, durationMs: change.durationMs, block })
    return change.open
  }, [anchor])
  const jump = useCallback((change: GeometryJump) => {
    const el = scrollRef?.current
    if (!el) return
    let top = change.top
    if (top === undefined) {
      const target = change.el
      if (!target) return
      const box = el.getBoundingClientRect()
      const rect = target.getBoundingClientRect()
      const docTop = rect.top - box.top + el.scrollTop
      const block = change.block ?? 'nearest'
      if (block === 'start') top = docTop
      else if (block === 'center') top = docTop - (el.clientHeight - rect.height) / 2
      else {
        if (rect.top < box.top) top = docTop
        else if (rect.bottom > box.bottom) top = docTop + rect.height - el.clientHeight
        else return
      }
    }
    anchor.reportJump({ top, behavior: change.behavior })
  }, [anchor, scrollRef])
  const report = useMemo<GeometryReport>(() => ({ toggle, jump }), [toggle, jump])
  useEffect(() => registerGeometryPort(sessionId, report), [sessionId, report])
  const onScrollWithFollow = useCallback(() => {
    anchor.onScroll(sessionId, !!scrollRef?.current)
    onScroll?.()
  }, [scrollRef, anchor, sessionId, onScroll])

  const { visible } = usePanelVisibility()
  const wasVisible = useRef(visible)
  useLayoutEffect(() => {
    const came = visible && !wasVisible.current
    wasVisible.current = visible
    if (came) anchor.noteUnpark()
  }, [visible, anchor])

  return {
    follow,
    jumpToBottom,
    returnToReading,
    forgetReading,
    onScrollWithFollow,
    report,
    seatActive,
    noteRowHeight,
  }
}
