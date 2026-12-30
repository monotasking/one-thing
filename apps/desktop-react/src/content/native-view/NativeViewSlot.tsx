import { useCallback, useEffect, useRef, useState } from 'react'
import { focusTree } from '../../focus/registry'
import { useFocusScope } from '../../focus/useFocusScope'
import { focusElement, registerFocusTarget } from '../../focus/target'
import { installNativeFocusSync, observeNativeFocus, requestNativeFocus } from '../../focus/native-focus'
import { dispatchSyntheticKey } from '../../focus/dispatch'
import { nativeViewBridge } from '../../data/browser-port'
import { useStageStore } from '../../stage/store'
import { useWorkbenchStore } from '../../workbench/store'
import { usePanelVisibility } from '../visibility'
import { startNativeViewKeymapDownlink } from './keymap-downlink'
import {
  adoptViewClaim,
  isCurrentViewHolder,
  recordViewSnapshot,
  releaseViewClaim,
  viewClaimOf,
} from './view-claim'
import { nativeCoverOver, nativeCoversAround } from '../../ui/native-cover'
import s from './NativeViewSlot.module.css'
import type { MutableRefObject } from 'react'
import type { FocusScopeId } from '../../focus/types'
import type { NativeViewBounds, NativeViewPush } from '../../data/browser-port'


interface Frame {
  bounds: NativeViewBounds
  visible: boolean
  z: number
}

function sameFrame(a: Frame | null, b: Frame): boolean {
  return (
    a !== null &&
    a.visible === b.visible &&
    a.z === b.z &&
    a.bounds.x === b.bounds.x &&
    a.bounds.y === b.bounds.y &&
    a.bounds.width === b.bounds.width &&
    a.bounds.height === b.bounds.height
  )
}

function regionOf(el: HTMLElement): string {
  return el.closest<HTMLElement>('[data-pane-region]')?.dataset.paneRegion ?? ''
}

const FLOAT_PREFIX = 'float:'

function floatRank(order: readonly string[], floatId: string): number {
  return order.indexOf(floatId)
}

function intersects(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

function overlayScopeCount(): number {
  let count = 0
  for (const node of focusTree.nodes().values()) {
    if ((node.kind === 'float' || node.kind === 'modal') && node.root && !node.inert) count += 1
  }
  return count
}

function overlayCovers(rect: DOMRect): boolean {
  for (const node of focusTree.nodes().values()) {
    if (node.kind !== 'float' && node.kind !== 'modal') continue
    if (!node.root || node.inert) continue
    const cover = node.root.closest<HTMLElement>('[data-overlay-scrim]') ?? node.root
    if (intersects(rect, cover.getBoundingClientRect())) return true
  }
  return false
}

export interface NativeViewSlotProps {
  viewId: string
  scope: FocusScopeId
  elementRef?: MutableRefObject<HTMLDivElement | null>
  className?: string
}

export function NativeViewSlot({ viewId, scope, elementRef, className }: NativeViewSlotProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const hostVisible = usePanelVisibility().visible
  const hostVisibleRef = useRef(hostVisible)
  const remeasureRef = useRef<() => void>(() => {})
  const { activate } = useFocusScope()
  const [snapshot, setSnapshot] = useState<string | null>(() => viewClaimOf(viewId)?.snapshot ?? null)
  const [snapshotShown, setSnapshotShown] = useState(false)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const releaseFocusTarget = useRef<(() => void) | undefined>(undefined)

  const setHost = useCallback(
    (el: HTMLDivElement | null) => {
      releaseFocusTarget.current?.()
      releaseFocusTarget.current = el
        ? registerFocusTarget(el, () => requestNativeFocus(el, viewId))
        : undefined
      hostRef.current = el
      if (elementRef) elementRef.current = el
    },
    [elementRef, viewId],
  )

  useEffect(() => startNativeViewKeymapDownlink(scope), [scope])
  useEffect(() => installNativeFocusSync(), [])

  useEffect(() => {
    const bridge = nativeViewBridge()
    const host = hostRef.current
    if (!bridge || !host) return

    let lastFrame: Frame | null = null
    const me = Symbol('native-view-slot')
    const claim = adoptViewClaim(viewId, me)
    let lastOccluded = claim.occluded
    let speaking = true
    let clearing = 0
    let scheduled = 0
    let disposed = false

    const measure = (): void => {
      scheduled = 0
      if (disposed || !host.isConnected) return
      if (!isCurrentViewHolder(viewId, me)) {
        speaking = false
        return
      }
      if (!speaking) {
        speaking = true
        lastFrame = null
        lastOccluded = claim.occluded
      }
      const rect = host.getBoundingClientRect()
      const region = regionOf(host)
      const order = useStageStore.getState().floatOrder
      const myFloat = region.startsWith(FLOAT_PREFIX) ? region.slice(FLOAT_PREFIX.length) : null
      const myRank = myFloat ? floatRank(order, myFloat) : -1

      const visible = hostVisibleRef.current && rect.width > 0 && rect.height > 0
      const frame: Frame = {
        bounds: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        visible,
        z: myRank >= 0 ? myRank + 1 : 0,
      }
      if (!sameFrame(lastFrame, frame)) {
        lastFrame = frame
        bridge.send({ verb: 'frame', viewId, ...frame })
      }

      let coveredByFloat = false
      if (visible) {
        for (const el of document.querySelectorAll<HTMLElement>('[data-float-body]')) {
          const floatId = el.dataset.floatBody ?? ''
          if (!floatId || floatId === myFloat) continue
          if (floatRank(order, floatId) <= myRank) continue
          if (intersects(rect, el.getBoundingClientRect())) {
            coveredByFloat = true
            break
          }
        }
      }
      watchCovers()
      const occluded =
        visible &&
        (coveredByFloat ||
          overlayCovers(rect) ||
          nativeCoverOver(host, rect) ||
          useWorkbenchStore.getState().dragging)
      if (occluded !== lastOccluded) {
        lastOccluded = occluded
        claim.occluded = occluded
        bridge.send({ verb: occluded ? 'occlude' : 'unocclude', viewId })
      }
      if (!occluded && !clearing && claim.snapshot !== null) {
        clearing = requestAnimationFrame(() => {
          clearing = 0
          recordViewSnapshot(viewId, null)
          setSnapshot(null)
        })
      }
    }

    const schedule = (): void => {
      if (disposed || scheduled) return
      scheduled = requestAnimationFrame(measure)
    }

    const observer = new ResizeObserver(schedule)
    observer.observe(host)

    /*
     * 报了名的浮层(`native-cover.ts`)多半经 portal 直接挂在 body 下:它们出现 / 消失
     * 不改任何 store,所以盯 body 的直接孩子。舞台层与全屏层跟着 store 变,上面那几条
     * 订阅已经会叫我。浮层自己变大变小(toast 少了一条、列表筛短了)由同一只
     * ResizeObserver 盯着 —— 量的时候把眼下这几块挂上去,走了的摘掉。
     */
    const watched = new Set<HTMLElement>()
    const slotEl: HTMLElement = host
    function watchCovers(): void {
      const now = new Set(nativeCoversAround(slotEl))
      for (const el of watched) {
        if (now.has(el)) continue
        observer.unobserve(el)
        watched.delete(el)
      }
      for (const el of now) {
        if (watched.has(el)) continue
        observer.observe(el)
        watched.add(el)
      }
    }
    const bodyWatch = new MutationObserver(schedule)
    bodyWatch.observe(document.body, { childList: true })

    let chasing = 0
    const chase = (): void => {
      measure()
      chasing = requestAnimationFrame(chase)
    }
    const onPointerDown = (): void => {
      if (!chasing) chasing = requestAnimationFrame(chase)
    }
    const onPointerUp = (): void => {
      if (chasing) cancelAnimationFrame(chasing)
      chasing = 0
      schedule()
    }

    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onPointerUp, true)
    const offStage = useStageStore.subscribe(schedule)
    const offWorkbench = useWorkbenchStore.subscribe(schedule)
    const offFocus = focusTree.subscribe(schedule)

    measure()

    remeasureRef.current = schedule
    return () => {
      disposed = true
      remeasureRef.current = () => {}
      if (scheduled) cancelAnimationFrame(scheduled)
      if (clearing) cancelAnimationFrame(clearing)
      if (chasing) cancelAnimationFrame(chasing)
      observer.disconnect()
      bodyWatch.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerUp, true)
      offStage()
      offWorkbench()
      offFocus()
      releaseViewClaim(viewId, me, (claim) => {
        bridge.send({
          verb: 'frame',
          viewId,
          bounds: { x: 0, y: 0, width: 0, height: 0 },
          visible: false,
          z: 0,
        })
        if (claim.occluded) bridge.send({ verb: 'unocclude', viewId })
      })
    }
  }, [viewId])

  useEffect(() => {
    hostVisibleRef.current = hostVisible
    remeasureRef.current()
  }, [hostVisible])

  useEffect(() => {
    const bridge = nativeViewBridge()
    if (!bridge) return
    return bridge.on((message: NativeViewPush) => {
      if (!('viewId' in message)) return
      if (message.viewId !== viewId) return
      switch (message.kind) {
        case 'snapshot':
          recordViewSnapshot(viewId, message.dataUrl)
          setSnapshot(message.dataUrl)
          return
        case 'focus':
          if (hostRef.current && hostVisibleRef.current && !overlayScopeCount()) {
            observeNativeFocus(hostRef.current, message.revision, () => activate('pointer'))
          }
          return
        case 'blur':
          return
        case 'key':
          dispatchSyntheticKey(message)
          return
      }
    })
  }, [viewId, activate])

  useEffect(() => {
    if (snapshot === null) {
      if (snapshotShown) setSnapshotShown(false)
      return
    }
    let raf = 0
    let cancelled = false
    const show = (): void => {
      if (cancelled) return
      raf = requestAnimationFrame(() => {
        if (!cancelled) setSnapshotShown(true)
      })
    }
    const img = imgRef.current
    const decoding = img?.decode?.()
    if (decoding) void decoding.then(show, show)
    else show()
    return () => {
      cancelled = true
      if (raf) cancelAnimationFrame(raf)
    }
  }, [snapshot, snapshotShown])

  /*
   * 图真的铺上了 → 告诉主进程可以藏真视图了(12-30「换图不许露底」,判词在
   * `electron/browser/layout.ts` 的 `SNAPSHOT_HANDOFF_MS`)。effect 跑在这一帧提交之后,
   * 那时图已经在 DOM 里显着;每张新图(1Hz 重拍)都说一次,主进程没在等就当没听见。
   */
  useEffect(() => {
    if (!snapshotShown || snapshot === null) return
    nativeViewBridge()?.send({ verb: 'snapshot-shown', viewId })
  }, [snapshotShown, snapshot, viewId])

  return (
    <div
      ref={setHost}
      data-focus-ring="none"
      className={className ? `${className} ${s.slot}` : s.slot}
      data-native-view={viewId}
      data-native-view-snapshot={snapshotShown || undefined}
      tabIndex={-1}
      onPointerDown={() => focusElement(hostRef.current)}
    >
      {snapshot !== null && (
        <img
          ref={imgRef}
          className={s.snapshot}
          src={snapshot}
          alt=""
          aria-hidden="true"
          data-testid="native-view-snapshot"
          hidden={!snapshotShown}
        />
      )}
    </div>
  )
}
