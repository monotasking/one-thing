import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode, RefObject } from 'react'
import { readInsets, useFloatTracking } from './float'
import { inkUnderPoints } from './ink-under-points'
import { overlayInkRect, useOverlaySurface } from './overlay-layer'
import { placeTag, stringPath, stringPoints, tagOutline } from './tooltip-tag'
import type { TagBox, TagPlacement, TagSide } from './tooltip-tag'
import s from './Tooltip.module.css'

const LANDING_ATTRIBUTE = 'data-tip-land'
const INK_CLEARANCE_X = 4
const INK_CLEARANCE_Y = 1
const HOLE_RADIUS = 3
const KNOT_RADIUS = 1.5

interface TagLayout {
  placement: TagPlacement
  width: number
  height: number
  gaps: TagBox[]
}

function isSide(value: string | null): value is TagSide {
  return value === 'top' || value === 'bottom' || value === 'left' || value === 'right'
}

function landingOf(anchor: HTMLElement): { side: TagSide; box: TagBox } | undefined {
  const surface = anchor.closest(`[${LANDING_ATTRIBUTE}]`)
  const side = surface?.getAttribute(LANDING_ATTRIBUTE) ?? null
  return surface && isSide(side) ? { side, box: surface.getBoundingClientRect() } : undefined
}

function layoutOf(anchor: HTMLElement, tag: HTMLElement | null, prefer: TagSide | undefined): TagLayout {
  const { top, edge } = readInsets()
  const width = tag?.offsetWidth ?? 0
  const height = tag?.offsetHeight ?? 0
  const placement = placeTag({
    anchor: anchor.getBoundingClientRect(),
    bounds: { left: edge, top, right: window.innerWidth - edge, bottom: window.innerHeight - edge },
    width,
    height,
    prefer,
    landing: landingOf(anchor),
  })
  const toViewport = ({ x, y }: { x: number; y: number }) => ({ x: x + placement.left, y: y + placement.top })
  const gaps = inkUnderPoints(stringPoints(placement).map(toViewport)).map((line) => ({
    left: line.left - placement.left - INK_CLEARANCE_X,
    top: line.top - placement.top - INK_CLEARANCE_Y,
    right: line.right - placement.left + INK_CLEARANCE_X,
    bottom: line.bottom - placement.top + INK_CLEARANCE_Y,
  }))
  return { placement, width, height, gaps }
}

export interface TooltipTagProps {
  id: string
  anchor: RefObject<HTMLElement | null>
  content: ReactNode
  prefer?: TagSide
  follow?: boolean
}

export function TooltipTag({ id, anchor, content, prefer, follow = false }: TooltipTagProps) {
  const tag = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  // 浮层层(试验):桌面壳里提示画进叠在网页之上的那片透明视图,网页不用让位。
  const surface = useOverlaySurface()
  const maskId = `tip-string-${useId().replace(/\W/g, '')}`
  const [layout, setLayout] = useState<TagLayout | null>(null)

  const measure = useCallback(() => {
    if (!anchor.current) return
    const next = layoutOf(anchor.current, tag.current, prefer)
    setLayout((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next))
  }, [anchor, prefer])
  useFloatTracking(measure, { active: true, key: content, scroll: true, everyFrame: follow })

  useLayoutEffect(() => {
    if (!surface) return
    surface.place(layout && tip.current ? overlayInkRect(tip.current, surface.root) : null)
  }, [surface, layout])

  const placement = layout?.placement
  const reach = placement ? Math.abs(placement.knot.x) + Math.abs(placement.knot.y) + (layout?.width ?? 0) : 0

  return createPortal(
    <div
      ref={tip}
      id={id}
      role="tooltip"
      className={s.tip}
      style={{ left: `${placement?.left ?? 0}px`, top: `${placement?.top ?? 0}px` }}
      data-side={placement?.side}
      data-mirrored={placement?.mirrored ? '' : undefined}
    >
      <div
        ref={tag}
        className={s.tag}
        style={placement && { transformOrigin: `${placement.hole.x}px ${placement.hole.y}px` }}
      >
        {layout && placement && (
          <svg className={s.paper} aria-hidden="true">
            <path d={tagOutline(layout.width, layout.height, placement.mirrored)} />
            <circle cx={placement.hole.x} cy={placement.hole.y} r={HOLE_RADIUS} />
          </svg>
        )}
        <div className={s.content}>{content}</div>
      </div>
      {layout && placement && (
        <svg className={s.string} aria-hidden="true">
          <mask id={maskId} maskUnits="userSpaceOnUse" x={-reach} y={-reach} width={reach * 2} height={reach * 2}>
            <rect className={s.maskShow} x={-reach} y={-reach} width={reach * 2} height={reach * 2} />
            {layout.gaps.map((gap) => (
              <rect
                key={`${gap.left}:${gap.top}`}
                className={s.maskHide}
                x={gap.left}
                y={gap.top}
                width={gap.right - gap.left}
                height={gap.bottom - gap.top}
              />
            ))}
          </mask>
          <g mask={`url(#${maskId})`}>
            <path className={s.thread} pathLength={1} d={stringPath(placement)} />
          </g>
          <circle className={s.knot} cx={placement.knot.x} cy={placement.knot.y} r={KNOT_RADIUS} />
        </svg>
      )}
    </div>,
    surface?.root ?? document.body,
  )
}
