import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useStageStore } from '../stage/store'
import { clampFloatRect, resizeFrom, snapSideAt } from '../stage/transitions'
import { setSnapSide } from './snap-hint'
import { occludedByFull, useWorkbenchStore } from '../workbench/store'
import { edgeRegion, floatRegion } from '../workbench/regions'
import { edgeBandOf } from '../workbench/drop'
import { windowRect } from '../workbench/drop-geometry'
import { placeOnEdge } from '../workbench/drop-commit'
import { PaneTree } from '../workbench/PaneTree'
import { contentFits, contentKindOf, refId } from '../workbench/kinds'
import { leafCount } from '../workbench/layout'
import { leavesOf } from '../workbench/tree'
import { useLiveTitleStore } from '../stage/live-title'
import { FocusScope } from '../focus/FocusScope'
import { useT } from '../i18n'
import { PointerTrack } from '../ui/drag'
import { exitMs } from './motion'
import type { PaneHostChrome } from '../workbench/PaneLeaf'
import type { PaneNode } from '../workbench/tree'
import type { FloatRect, ShelfSide } from '../stage/types'
import type { ResizeDir } from '../stage/transitions'
import s from './FloatWindow.module.css'

const HANDLES: Array<{ dir: ResizeDir; cls: string }> = [
  { dir: 'n', cls: s.hN },
  { dir: 's', cls: s.hS },
  { dir: 'w', cls: s.hW },
  { dir: 'e', cls: s.hE },
  { dir: 'nw', cls: s.hNW },
  { dir: 'ne', cls: s.hNE },
  { dir: 'sw', cls: s.hSW },
  { dir: 'se', cls: s.hSE },
]

interface WindowProps {
  id: string
  order: number
  leaving?: boolean
}

function FloatWindow({ id, order, leaving }: WindowProps) {
  const t = useT()
  const region = floatRegion(id)
  const tree = useWorkbenchStore((st) => st.regions[region])
  const occluded = useWorkbenchStore((st) => occludedByFull(st, region))
  const stored = useStageStore((st) => st.floats[id])
  const focusFloat = useStageStore((st) => st.focusFloat)
  const moveFloat = useStageStore((st) => st.moveFloat)
  const resizeFloat = useStageStore((st) => st.resizeFloat)
  const floatWindowToEdge = useStageStore((st) => st.floatWindowToEdge)
  const closeFloat = useStageStore((st) => st.closeFloat)
  const titles = useLiveTitleStore((st) => st.titles)

  const [live, setLive] = useState<FloatRect | null>(null)
  const liveRef = useRef<FloatRect | null>(null)

  const lastTree = useRef<PaneNode | undefined>(undefined)
  if (tree) lastTree.current = tree
  const shownTree = tree ?? (leaving ? lastTree.current : undefined)
  const rect = live ?? stored
  const title = useMemo(() => activeTitleOf(shownTree, titles) ?? t('float.window'), [shownTree, titles, t])
  const begin = useCallback(
    (e: ReactPointerEvent<HTMLElement>, dir: ResizeDir | null) => {
      if (e.button !== 0 || !rect) return
      e.preventDefault()
      focusFloat(id)
      const el = e.currentTarget
      const from = rect
      const startX = e.clientX
      const startY = e.clientY
      const vp = { w: window.innerWidth, h: window.innerHeight }
      const win = windowRect()
      let landing: ShelfSide | null = null

      const clearLive = () => {
        liveRef.current = null
        setLive(null)
        setSnapSide(null)
      }

      PointerTrack.open(el, e.pointerId, {
        move: (ev) => {
          const dx = ev.clientX - startX
          const dy = ev.clientY - startY
          const next = clampFloatRect(
            dir ? resizeFrom(from, dir, dx, dy) : { ...from, x: from.x + dx, y: from.y + dy },
            vp,
          )
          liveRef.current = next
          setLive(next)
          if (dir) return
          const near = snapSideAt({ x: ev.clientX, y: ev.clientY }, vp, (side) => edgeBandOf(side, win))
          landing = near && fitsOnEdge(lastTree.current, near) ? near : null
          setSnapSide(landing)
        },
        end: () => {
          const final = liveRef.current
          clearLive()
          if (!final) return
          if (dir) {
            resizeFloat(id, final)
            return
          }
          const side = landing
          if (side) placeOnEdge(side, () => floatWindowToEdge(id, side))
          else moveFloat(id, final.x, final.y)
        },
        cancel: clearLive,
      })
    },
    [rect, id, focusFloat, moveFloat, resizeFloat, floatWindowToEdge],
  )

  const onChromePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (!isDragBlank(e.target)) return
      begin(e, null)
    },
    [begin],
  )

  const host = useMemo<PaneHostChrome>(
    () => ({ onChromePointerDown, hide: () => closeFloat(id) }),
    [onChromePointerDown, closeFloat, id],
  )

  if (!shownTree || !rect) return null
  const multi = leafCount(shownTree) > 1

  return (
    <FocusScope scope="float-layer" owner={id} inert={occluded || leaving}>
      {({ scopeProps }) => (
        <section
          {...scopeProps}
          inert={occluded || leaving || undefined}
          className={leaving ? `${s.win} ${s.leaving}` : s.win}
          style={{
            left: `${rect.x}px`,
            top: `${rect.y}px`,
            width: `${rect.w}px`,
            height: `${rect.h}px`,
            zIndex: `calc(var(--z-float) + ${Math.max(order, 0)})`,
          }}
          role="dialog"
          aria-label={title}
          onPointerDown={() => focusFloat(id)}
        >
          <div
            className={s.body}
            data-float-body={id}
            data-pane-region={region}
            data-pane-multi={multi || undefined}
          >
            <PaneTree node={shownTree} host={host} />
          </div>

          {HANDLES.map((h) => (
            <div
              key={h.dir}
              className={`${s.handle} ${h.cls}`}
              aria-hidden="true"
              onPointerDown={(e) => begin(e, h.dir)}
            />
          ))}

        </section>
      )}
    </FocusScope>
  )
}

function isDragBlank(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true
  return target.closest('button,[role="tab"],input,textarea,[contenteditable="true"]') === null
}

function fitsOnEdge(tree: PaneNode | undefined, side: ShelfSide): boolean {
  if (!tree) return true
  return leavesOf(tree).every((leaf) => leaf.tabs.every((ref) => contentFits(ref, edgeRegion(side))))
}

function activeTitleOf(
  tree: PaneNode | undefined,
  titles: Record<string, { text: string }>,
): string | null {
  const leaf = tree ? leavesOf(tree)[0] : null
  const ref = leaf?.tabs[leaf.active]
  if (!ref) return null
  return titles[refId(ref)]?.text ?? contentKindOf(ref.kind)?.title(ref).text ?? ref.key
}

export function FloatLayer() {
  const order = useStageStore((st) => st.floatOrder)
  const [leaving, setLeaving] = useState<string[]>([])
  const prev = useRef<string[]>(order)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  if (prev.current !== order) {
    const newlyGone = prev.current.filter((id) => !order.includes(id) && !leaving.includes(id))
    prev.current = order
    if (newlyGone.length > 0 && exitMs() > 0) setLeaving((l) => [...l, ...newlyGone])
  }

  useEffect(() => {
    for (const id of leaving) {
      if (order.includes(id)) {
        const timer = timers.current.get(id)
        if (timer) clearTimeout(timer)
        timers.current.delete(id)
        setLeaving((l) => l.filter((x) => x !== id))
        continue
      }
      if (timers.current.has(id)) continue
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id)
          setLeaving((l) => l.filter((x) => x !== id))
        }, exitMs()),
      )
    }
  }, [leaving, order])
  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), [])

  const shown = [
    ...order.map((id, i) => ({ id, at: i, leaving: false })),
    ...leaving
      .filter((id) => !order.includes(id))
      .map((id, i) => ({ id, at: order.length + i, leaving: true })),
  ]
  return (
    <>
      {shown.map((w) => (
        <FloatWindow key={w.id} id={w.id} order={w.at} leaving={w.leaving} />
      ))}
    </>
  )
}
