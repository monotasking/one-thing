import { useCallback } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { PanelBottom, PanelLeft, PanelRight } from './icons'
import type { LucideIcon } from './icons'
import { currentMotionTier, LAND_MS } from './motion'
import { IconButton } from '../ui/IconButton'
import { useStageStore } from '../stage/store'
import { stageLauncherForShelf } from '../stage/launchers'
import { shelfPickerRef } from '../content/kinds/shelf-picker-ref'
import { edgeRegion } from '../workbench/regions'
import { useWorkbenchStore } from '../workbench/store'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { NavigateArrows } from '../workbench/NavigateArrows'
import type { ShelfSide } from '../stage/types'


const TOGGLE_ICON: Record<ShelfSide, LucideIcon> = {
  left: PanelLeft,
  right: PanelRight,
  bottom: PanelBottom,
}

const NAME_KEY: Record<ShelfSide, MessageKey> = {
  left: 'shelf.labelLeft',
  right: 'shelf.labelRight',
  bottom: 'shelf.labelBottom',
}

interface ShelfToggleButtonProps {
  side: ShelfSide
  flight?: boolean
  collapsed?: boolean
  onToggle?: () => void
  pressed?: boolean
}

export function ShelfToggleButton({
  side,
  flight = true,
  collapsed: collapsedOverride,
  onToggle,
  pressed,
}: ShelfToggleButtonProps) {
  const t = useT()
  const storedCollapsed = useStageStore((st) => st.shelves[side].collapsed)
  const collapsed = collapsedOverride ?? storedCollapsed
  const name = t(NAME_KEY[side])
  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (onToggle) {
        onToggle()
        return
      }
      if (flight) toggleShelfWithFlight(side, event.currentTarget)
      else useStageStore.getState().toggleShelfCollapsed(side)
    },
    [flight, onToggle, side],
  )

  return (
    <IconButton
      icon={TOGGLE_ICON[side]}
      size="xs"
      label={t(collapsed ? 'shelf.expand' : 'shelf.collapse', { name })}
      pressed={pressed}
      data-shelf-toggle={side}
      onClick={handleClick}
    />
  )
}

export function TopBarShelfToggles({
  place,
  className,
}: {
  place: 'lead' | 'trailing'
  className?: string
}) {
  const leftPresent = useWorkbenchStore((st) => st.regions[edgeRegion('left')] !== undefined)
  const rightPresent = useWorkbenchStore((st) => st.regions[edgeRegion('right')] !== undefined)
  const bottomPresent = useWorkbenchStore((st) => st.regions[edgeRegion('bottom')] !== undefined)
  const leftCollapsed = useStageStore((st) => st.shelves.left.collapsed)
  const rightCollapsed = useStageStore((st) => st.shelves.right.collapsed)
  const bottomCollapsed = useStageStore((st) => st.shelves.bottom.collapsed)
  const bottomOpener = stageLauncherForShelf('bottom')

  if (place === 'lead') {
    if (!leftPresent || !leftCollapsed) return null
    return (
      <div className={className} data-testid="topbar-shelf-toggles-lead">
        <NavigateArrows />
        <ShelfToggleButton side="left" />
      </div>
    )
  }

  return (
    <div className={className} data-testid="topbar-shelf-toggles-trailing">
      <ShelfToggleButton
        side="bottom"
        flight={false}
        collapsed={bottomPresent ? bottomCollapsed : true}
        pressed={bottomPresent && !bottomCollapsed}
        onToggle={
          bottomPresent
            ? undefined
            : bottomOpener
              ?
                () => (bottomOpener.openIn ? bottomOpener.openIn(edgeRegion('bottom')) : bottomOpener.open())
              : () => openShelfPicker('bottom')
        }
      />
      <ShelfToggleButton
        side="right"
        flight={false}
        collapsed={rightPresent ? rightCollapsed : true}
        pressed={rightPresent && !rightCollapsed}
        onToggle={rightPresent ? undefined : () => openShelfPicker('right')}
      />
    </div>
  )
}

function openShelfPicker(side: ShelfSide): void {
  useStageStore.getState().placeRef(shelfPickerRef(side), edgeRegion(side))
}


interface Flight {
  ghost: HTMLElement
  raf: number
  source: HTMLElement
  destination: HTMLElement | null
}

const flights = new Map<ShelfSide, Flight>()

export function clampFlightX(axis: -1 | 0 | 1, rawX: number, lastX: number): number {
  if (axis === 0) return rawX
  return axis < 0 ? Math.min(rawX, lastX) : Math.max(rawX, lastX)
}

export function toggleShelfWithFlight(side: ShelfSide, source: HTMLElement): void {
  const collapsedBefore = useStageStore.getState().shelves[side].collapsed
  const toggle = useStageStore.getState().toggleShelfCollapsed
  const rect = source.getBoundingClientRect()
  if (currentMotionTier() === 'none' || rect.width <= 0 || rect.height <= 0) {
    toggle(side)
    return
  }

  cancelFlight(side)
  const hadFocus = document.activeElement === source
  source.style.visibility = 'hidden'
  const ghost = snapshotOf(source, rect)
  document.body.appendChild(ghost)
  toggle(side)

  const flight: Flight = { ghost, raf: 0, source, destination: null }
  flights.set(side, flight)
  let waitStart = 0
  let startedAt = 0
  const axis = side === 'left' ? (collapsedBefore ? 1 : -1) : 0
  let lastX = 0

  const frame = (now: number) => {
    if (!waitStart) waitStart = now
    const destination = liveToggleOf(side, source)
    if (!destination) {
      if (now - waitStart > 64) finishFlight(side, null, false)
      else flight.raf = requestAnimationFrame(frame)
      return
    }
    if (!startedAt) {
      startedAt = now
      flight.destination = destination
      destination.style.visibility = 'hidden'
    }
    const target = destination.getBoundingClientRect()
    const progress = Math.min(1, (now - startedAt) / LAND_MS)
    const eased = 1 - (1 - progress) ** 3
    const x = clampFlightX(axis, (target.left - rect.left) * eased, lastX)
    lastX = x
    const y = (target.top - rect.top) * eased
    ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`
    if (progress >= 1) {
      finishFlight(side, destination, hadFocus)
      return
    }
    flight.raf = requestAnimationFrame(frame)
  }

  flight.raf = requestAnimationFrame(frame)
}

function snapshotOf(source: HTMLElement, rect: DOMRect): HTMLElement {
  const ghost = source.cloneNode(true) as HTMLElement
  ghost.removeAttribute('data-shelf-toggle')
  ghost.removeAttribute('aria-describedby')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.tabIndex = -1
  const style = ghost.style
  style.visibility = 'visible'
  style.position = 'fixed'
  style.left = `${rect.left}px`
  style.top = `${rect.top}px`
  style.width = `${rect.width}px`
  style.height = `${rect.height}px`
  style.margin = '0'
  style.pointerEvents = 'none'
  style.zIndex = 'calc(var(--z-toast) + 1)'
  style.transform = 'translate3d(0, 0, 0)'
  style.transition = 'none'
  style.willChange = 'transform'
  style.boxSizing = 'border-box'
  return ghost
}

function liveToggleOf(side: ShelfSide, source: HTMLElement): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-shelf-toggle="${side}"]`)
  for (const node of nodes) {
    if (node !== source && node.getClientRects().length > 0) return node
  }
  return null
}

function finishFlight(side: ShelfSide, destination: HTMLElement | null, focus: boolean): void {
  const flight = flights.get(side)
  if (!flight) return
  flights.delete(side)
  cancelAnimationFrame(flight.raf)
  flight.ghost.remove()
  flight.source.style.removeProperty('visibility')
  const target = destination ?? flight.destination
  if (target) {
    target.style.removeProperty('visibility')
    if (focus) target.focus({ preventScroll: true })
  }
}

function cancelFlight(side: ShelfSide): void {
  finishFlight(side, null, false)
}
