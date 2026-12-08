import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { startStage, useStageStore } from '../stage/store'
import { startSessionProjection } from '../content/session-projection'
import { currentSessionOf, sessionRefIdOf } from '../content/session-ref'
import { StageFocusFollow } from '../stage/focus-follow'
import { useViewportReclamp } from '../stage/viewport-reclamp'
import { useKeymapCommandRunner } from '../keymap/dispatch'
import { FocusScope } from '../focus/FocusScope'
import { useFocusDispatch } from '../focus/dispatch'
import { startKeymapDownlink } from '../content/native-view/keymap-downlink'
import { startWindowFocusDownlink } from '../content/native-view/window-focus-downlink'
import { focusTree } from '../focus/registry'
import { runAfterCommit } from '../focus/after-commit'
import { TopBar } from './TopBar'
import { Dock } from './Dock'
import { StageOverlay } from './StageOverlay'
import { FullLayer } from './FullLayer'
import { EdgeShelf } from './EdgeShelf'
import { SnapHint } from './SnapHint'
import { FloatLayer } from './FloatWindow'
import { DragLayer, DropOverlay, isDragActive } from '../ui/drag'
import { ToastHost } from '../ui/Toast'
import { ConfirmHost } from '../ui/Dialog'
import { WorkspacePalette } from '../workspace/components/WorkspacePalette'
import { OpenDirDialog } from '../content/files/OpenDirDialog'
import { AcpImportDialog } from '../content/acp-import/AcpImportDialog'
import { CenterRegion } from '../workbench/CenterRegion'
import { useWorkbenchStore } from '../workbench/store'
import { useHostFullScreen } from './useHostFullScreen'
import { useHostTrafficLights } from './useHostTrafficLights'
import { ViewerCloseHost } from '../content/viewer/close-hub'
import { DOCK_HIDE_DELAY_MS, DOCK_WAKE_DWELL_MS } from './motion'
import { useT } from '../i18n'
import { NOTIFICATIONS_ITEM_ID } from '../stage/items'
import { SHELF_SIDES, settledDockRect, shouldShowDock, withinDockWakeBand } from '../stage/transitions'
import type { Rect } from '../stage/transitions'
import type { Point } from '../stage/types'
import { DOCK_AXIS } from '../stage/types'
import type { DockAlign, DockDisplay, DockEdge } from '../stage/types'
import s from './AppShell.module.css'

const EDGE_CLASS: Record<DockEdge, string> = {
  bottom: s.edgeBottom,
  top: s.edgeTop,
  left: s.edgeLeft,
  right: s.edgeRight,
}

const ALIGN_CLASS: Record<'x' | 'y', Record<DockAlign, string>> = {
  x: { start: s.alignXStart, center: s.alignXCenter, end: s.alignXEnd },
  y: { start: s.alignYStart, center: s.alignYCenter, end: s.alignYEnd },
}

export function AppShell() {
  const t = useT()

  useLayoutEffect(() => startStage(), [])

  useLayoutEffect(() => startSessionProjection(), [])
  const dockDisplay = useStageStore((st) => st.dockDisplay)
  const dockEdge = useStageStore((st) => st.dockEdge)

  const fullOpen = useWorkbenchStore((st) => st.full !== null)
  const effectiveDockDisplay: DockDisplay = fullOpen ? 'autohide' : dockDisplay

  const hostFullScreen = useHostFullScreen()
  const trafficLights = useHostTrafficLights()
  const dockAlign = useStageStore((st) => st.dockAlign)
  const clickDockIcon = useStageStore((st) => st.clickDockIcon)

  useFocusDispatch({ runCommand: useKeymapCommandRunner() })

  useEffect(() => startKeymapDownlink(), [])
  useEffect(() => startWindowFocusDownlink(), [])

  useViewportReclamp()

  useEffect(() => {
    const send = () => {
      const chatOwner = focusLeafSessionOwner()
      const landed =
        focusTree.activateScope('composer', { reason: 'restore' })
        || focusTree.activateScope('chat', { reason: 'restore', owner: chatOwner })
        || focusTree.activateScope('root', { reason: 'restore' })
      if (!landed) focusTree.recoverOrphanFocus()
      return landed
    }
    send()
    if (focusTree.current()?.scope !== 'composer') runAfterCommit(send)
  }, [])

  const escapeTopmost = useStageStore((st) => st.escapeTopmost)



  const [peeking, setPeeking] = useState(false)
  const autohide = effectiveDockDisplay === 'autohide'
  const hidden = autohide && !peeking
  const dockRef = useRef<HTMLElement>(null)
  const peekingRef = useRef(false)

  useEffect(() => {
    if (!autohide) {
      peekingRef.current = false
      setPeeking(false)
      return
    }
    let hideTimer: ReturnType<typeof setTimeout> | null = null
    const cancelHide = () => {
      if (hideTimer) {
        clearTimeout(hideTimer)
        hideTimer = null
      }
    }
    const scheduleHide = () => {
      if (hideTimer) return
      hideTimer = setTimeout(() => {
        hideTimer = null
        setShown(false)
      }, DOCK_HIDE_DELAY_MS)
    }

    let wakeTimer: ReturnType<typeof setTimeout> | null = null
    let bandEnteredAt = 0
    let lastPointer: Point | null = null
    const cancelWake = () => {
      if (wakeTimer) {
        clearTimeout(wakeTimer)
        wakeTimer = null
      }
      lastPointer = null
    }
    const inset = dockRef.current
      ? Number.parseFloat(getComputedStyle(dockRef.current)[dockEdge])
      : Number.NaN

    let geom: { rect?: Rect } | null = null
    let viewport = { w: window.innerWidth, h: window.innerHeight }
    const invalidate = () => {
      geom = null
    }
    const onResize = () => {
      viewport = { w: window.innerWidth, h: window.innerHeight }
      invalidate()
    }
    const plain = (b: DOMRect): Rect => ({ left: b.left, right: b.right, top: b.top, bottom: b.bottom })
    const measure = () => {
      const box = dockRef.current?.getBoundingClientRect()
      geom = {
        rect: box
          ? settledDockRect(plain(box), viewport, dockEdge, Number.isFinite(inset) ? inset : 0)
          : undefined,
      }
      return geom
    }
    window.addEventListener('resize', onResize)
    const hostEl = dockRef.current
    const classWatch = new MutationObserver(invalidate)
    const treeWatch = new MutationObserver(invalidate)
    if (hostEl) {
      classWatch.observe(hostEl, { attributes: true, attributeFilter: ['class'] })
      treeWatch.observe(hostEl, { childList: true, subtree: true })
    }

    const setShown = (next: boolean) => {
      if (peekingRef.current === next) return
      peekingRef.current = next
      setPeeking(next)
      invalidate()
    }

    const onMove = (e: PointerEvent) => {
      const pointer = { x: e.clientX, y: e.clientY }
      const shown = peekingRef.current
      if (pointer.x < 0 || pointer.y < 0 || pointer.x > viewport.w || pointer.y > viewport.h) {
        onLeaveWindow()
        return
      }
      if (!shown) {
        if (isDragActive() || !withinDockWakeBand(pointer, viewport, dockEdge)) {
          cancelWake()
          return
        }
        lastPointer = pointer
        if (!wakeTimer) {
          bandEnteredAt = Date.now()
          wakeTimer = setTimeout(() => {
            wakeTimer = null
            const settledPointer = lastPointer
            if (!settledPointer) return
            if (
              shouldShowDock({
                shown: false,
                pointer: settledPointer,
                viewport,
                edge: dockEdge,
                dwelledMs: Date.now() - bandEnteredAt,
                dragging: isDragActive(),
              })
            ) {
              cancelHide()
              setShown(true)
            }
          }, DOCK_WAKE_DWELL_MS)
        }
        return
      }
      const g = geom ?? measure()
      if (shouldShowDock({ shown: true, pointer, viewport, edge: dockEdge, rect: g?.rect })) {
        cancelHide()
        setShown(true)
        return
      }
      scheduleHide()
    }
    const onLeaveWindow = () => {
      cancelWake()
      if (peekingRef.current) scheduleHide()
    }
    const onMouseOut = (e: MouseEvent) => {
      if (e.relatedTarget === null) onLeaveWindow()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onLeaveWindow()
    }
    window.addEventListener('pointermove', onMove)
    document.addEventListener('pointerleave', onLeaveWindow)
    document.addEventListener('mouseout', onMouseOut)
    window.addEventListener('blur', onLeaveWindow)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelHide()
      cancelWake()
      classWatch.disconnect()
      treeWatch.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerleave', onLeaveWindow)
      document.removeEventListener('mouseout', onMouseOut)
      window.removeEventListener('blur', onLeaveWindow)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [autohide, dockEdge])

  const dockClass = [
    s.dock,
    EDGE_CLASS[dockEdge],
    ALIGN_CLASS[DOCK_AXIS[dockEdge]][dockAlign],
    hidden && s.hidden,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <FocusScope scope="root" onEscape={escapeTopmost}>
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          className={s.shell}
          data-host-fullscreen={hostFullScreen ? 'true' : undefined}
          data-host-traffic={trafficLights ? undefined : 'none'}
        >
          <StageFocusFollow />
          <div className={s.frame}>
            <EdgeShelf side="left" />
            <div className={s.column}>
              <TopBar />

              <main className={s.main}>
                <h1 className="visually-hidden">{t('a11y.appTitle')}</h1>
                {SHELF_SIDES.filter((side) => side === 'bottom').map((side) => (
                  <EdgeShelf key={side} side={side} />
                ))}
                <div className={s.center}>
                  <CenterRegion />
                </div>
              </main>
            </div>
            <EdgeShelf side="right" />
          </div>

          <FullLayer />

          <nav ref={dockRef} className={dockClass} aria-label={t('dock.label')}>
            <Dock />
          </nav>

          <FloatLayer />

          <SnapHint />

          <DropOverlay />
          <DragLayer />

          <StageOverlay />

          <WorkspacePalette />

          <OpenDirDialog />

          <AcpImportDialog />

          <ConfirmHost />

          <ViewerCloseHost />

          <ToastHost
            closeLabel={t('common.close')}
            moreText={(count) => t('notify.more', { count })}
            onMore={() => clickDockIcon(NOTIFICATIONS_ITEM_ID)}
          />
        </div>
      )}
    </FocusScope>
  )
}

function focusLeafSessionOwner(): string {
  const { regions, focusLeafId } = useWorkbenchStore.getState()
  return sessionRefIdOf(currentSessionOf(regions, focusLeafId))
}
