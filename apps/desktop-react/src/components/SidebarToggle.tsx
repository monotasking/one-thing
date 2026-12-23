import { useCallback } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { handFocusTo, holdsFocus } from '../focus/hand-over'
import { useT } from '../i18n'
import { useStageStore } from '../stage/store'
import { DotIconButton } from './entries/EntryButton'
import { useEntriesDot } from './entries/use-entry'
import { PanelLeft } from './icons'
import { currentMotionTier, LAND_MS } from './motion'

export function SidebarToggleButton({ place }: { place: 'sidebar' | 'topbar' }) {
  const t = useT()
  const news = useEntriesDot('global')
  const onClick = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => toggleSidebarWithFlight(event.currentTarget), [])
  return (
    <DotIconButton
      dot={place === 'topbar' && news}
      icon={PanelLeft}
      size="xs"
      label={t(place === 'sidebar' ? 'sidebar.collapse' : 'sidebar.expand')}
      data-sidebar-toggle={place}
      onClick={onClick}
    />
  )
}

interface Flight {
  ghost: HTMLElement
  raf: number
  source: HTMLElement
  destination: HTMLElement | null
}

const flights = new Set<Flight>()

export function clampFlightX(axis: -1 | 0 | 1, rawX: number, lastX: number): number {
  if (axis === 0) return rawX
  return axis < 0 ? Math.min(rawX, lastX) : Math.max(rawX, lastX)
}

export function toggleSidebarWithFlight(source: HTMLElement): void {
  const { collapsed } = useStageStore.getState().sidebar
  const toggle = () => useStageStore.getState().setSidebarCollapsed(!collapsed)
  const rect = source.getBoundingClientRect()
  const hadFocus = holdsFocus(source)
  for (const flying of [...flights]) finishFlight(flying, null, false)
  if (currentMotionTier() === 'none' || rect.width <= 0 || rect.height <= 0) {
    toggle()
    if (hadFocus) requestAnimationFrame(() => handFocusTo(otherToggle(source)))
    return
  }
  const ghost = snapshotOf(source, rect)
  seatOf(source).style.visibility = 'hidden'
  document.body.appendChild(ghost)
  toggle()

  const flight: Flight = { ghost, raf: 0, source, destination: null }
  flights.add(flight)
  const axis = collapsed ? 1 : -1
  let waitStart = 0
  let startedAt = 0
  let lastX = 0
  const frame = (now: number) => {
    if (!waitStart) waitStart = now
    const destination = otherToggle(source)
    if (!destination) {
      if (now - waitStart > 64) finishFlight(flight, null, false)
      else flight.raf = requestAnimationFrame(frame)
      return
    }
    if (!startedAt) {
      startedAt = now
      flight.destination = destination
      seatOf(destination).style.visibility = 'hidden'
    }
    const target = destination.getBoundingClientRect()
    const progress = Math.min(1, (now - startedAt) / LAND_MS)
    const eased = 1 - (1 - progress) ** 3
    lastX = clampFlightX(axis, (target.left - rect.left) * eased, lastX)
    ghost.style.transform = `translate3d(${lastX}px, ${(target.top - rect.top) * eased}px, 0)`
    if (progress >= 1) {
      finishFlight(flight, destination, hadFocus)
      return
    }
    flight.raf = requestAnimationFrame(frame)
  }
  flight.raf = requestAnimationFrame(frame)
}

const seatOf = (button: HTMLElement): HTMLElement => button.closest<HTMLElement>('[data-dot-slot]') ?? button

function snapshotOf(source: HTMLElement, rect: DOMRect): HTMLElement {
  const ghost = source.cloneNode(true) as HTMLElement
  ghost.removeAttribute('data-sidebar-toggle')
  ghost.removeAttribute('aria-describedby')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.tabIndex = -1
  Object.assign(ghost.style, {
    visibility: 'visible',
    position: 'fixed',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    pointerEvents: 'none',
    zIndex: 'calc(var(--z-toast) + 1)',
    transform: 'translate3d(0, 0, 0)',
    transition: 'none',
    willChange: 'transform',
    boxSizing: 'border-box',
  })
  return ghost
}

function otherToggle(source: HTMLElement): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>('[data-sidebar-toggle]')
  for (const node of nodes) if (node !== source && !node.closest('[inert]') && node.getClientRects().length > 0) return node
  return null
}

function finishFlight(flight: Flight, destination: HTMLElement | null, focus: boolean): void {
  if (!flights.delete(flight)) return
  cancelAnimationFrame(flight.raf)
  flight.ghost.remove()
  seatOf(flight.source).style.removeProperty('visibility')
  const target = destination ?? flight.destination
  if (!target) return
  seatOf(target).style.removeProperty('visibility')
  if (focus) handFocusTo(target)
}
