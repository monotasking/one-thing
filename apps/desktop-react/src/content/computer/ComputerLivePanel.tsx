import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { ComputerMini } from '../../computer-mini/ComputerMini'
import { computerHolderSource } from '../../data/computer-source'
import { computerPanel } from '../../data/computer-panel'
import { defaultMiniDeps, MiniSource } from '../../data/next/computer-mini-next'
import { nextApi } from '../../data/next/next-connection'
import { nextStream } from '../../data/next/next-stream'
import { useT } from '../../i18n'
import s from './ComputerLivePanel.module.css'

/** 拖过之后的位置:离会话区右边、上边各多远(屏幕点)。记在 localStorage,换会话、重开都还在。 */
export interface PanelSpot {
  readonly right: number
  readonly top: number
}

const SPOT_KEY = 'onething.computer-panel'

export function readPanelSpot(): PanelSpot | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SPOT_KEY) ?? 'null') as Partial<PanelSpot> | null
    return raw && Number.isFinite(raw.right) && Number.isFinite(raw.top) ? { right: raw.right as number, top: raw.top as number } : null
  } catch {
    return null
  }
}

function writePanelSpot(spot: PanelSpot): void {
  try {
    localStorage.setItem(SPOT_KEY, JSON.stringify(spot))
  } catch {
    // 存不下就只在这一次记着。
  }
}

/** 拖到哪儿都夹在会话区里:整块画面不出边。 */
export function clampPanelSpot(spot: PanelSpot, area: { width: number; height: number }, panel: { width: number; height: number }): PanelSpot {
  const maxRight = Math.max(0, area.width - panel.width)
  const maxTop = Math.max(0, area.height - panel.height)
  return { right: Math.min(Math.max(0, Math.round(spot.right)), maxRight), top: Math.min(Math.max(0, Math.round(spot.top)), maxTop) }
}

/**
 * **会话里的电脑操控画面**(12-27 用户拍,换掉独立的置顶小窗口):占着电脑的那个会话右上角浮一块画面,
 * 画被操控那扇窗口的每一步(`ComputerMini`:一帧截图、onething 自己的鼠标、点击波纹、等你确认时的「允许 / 拒绝」、停止)。
 * 拖标题行能挪到会话区里别的位置(夹在会话区里,记住位置);「收起」之后标题栏「正在操控」旁的开关再打开。
 * 开合由 `data/computer-panel.ts` 定;只在新后端上有。
 */
export function ComputerLivePanel({ sessionId }: { sessionId: string }) {
  const panel = useSyncExternalStore(computerPanel.subscribe, () => computerPanel.state)
  if (!panel.visible || panel.sessionId !== sessionId || sessionId === '' || !computerHolderSource()) return null
  return <FloatingPanel />
}

function FloatingPanel() {
  const t = useT()
  const [source] = useState(() => new MiniSource(defaultMiniDeps(nextApi, nextStream)))
  useEffect(() => {
    source.start()
    return () => source.close()
  }, [source])
  const [spot, setSpot] = useState<PanelSpot | null>(readPanelSpot)
  const ref = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ x: number; y: number; from: PanelSpot } | null>(null)

  const measure = useCallback((): { area: DOMRect; panel: DOMRect } | null => {
    const node = ref.current
    const area = node?.offsetParent?.getBoundingClientRect()
    return node && area ? { area, panel: node.getBoundingClientRect() } : null
  }, [])

  const onHeadPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
    const box = measure()
    if (!box) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, y: event.clientY, from: { right: box.area.right - box.panel.right, top: box.panel.top - box.area.top } }
  }, [measure])

  const onHeadPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const start = drag.current
    const box = measure()
    if (!start || !box) return
    setSpot(clampPanelSpot({ right: start.from.right - (event.clientX - start.x), top: start.from.top + (event.clientY - start.y) }, box.area, box.panel))
  }, [measure])

  const onHeadPointerUp = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!drag.current) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    setSpot((current) => {
      if (current) writePanelSpot(current)
      return current
    })
  }, [])

  return (
    <div
      ref={ref}
      className={s.panel}
      data-placed={spot ? '' : undefined}
      data-testid="computer-live-panel"
      style={spot ? ({ '--right': spot.right, '--top': spot.top } as CSSProperties) : undefined}
    >
      <ComputerMini
        source={source}
        t={t}
        onCollapse={() => computerPanel.collapse()}
        head={{ onPointerDown: onHeadPointerDown, onPointerMove: onHeadPointerMove, onPointerUp: onHeadPointerUp, onPointerCancel: onHeadPointerUp }}
      />
    </div>
  )
}
