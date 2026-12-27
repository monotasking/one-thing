import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { ChevronDown, resolveIcon, X } from '../components/icons'
import { currentMotionTier } from '../components/motion'
import { glideTo, stopGlide } from './glide'
import { ButtonBase } from './ButtonBase'
import { StatusDot } from './StatusDot'
import { Tooltip } from './Tooltip'
import { useRoving } from './a11y/roving'
import s from './Tabs.module.css'

export interface TabSpec {
  id: string
  label: string
  note?: string
  icon?: string
  iconNode?: ReactNode
  full?: boolean
  shrink?: boolean
  dirty?: boolean
  tip?: ReactNode
  closable?: boolean
  slots?: number
  preview?: string
  renamable?: boolean
}

export type TabFace = 'text' | 'icon'

export const TAB_CLOSE_GUARD_MS = 500
const REVEAL_SETTLE_MS = 500
const REVEAL_PEEK_PX = 26
const EDGE_SLACK_PX = 1

interface TabsProps {
  items: readonly TabSpec[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose?: (id: string) => void
  face?: TabFace
  onTabPointerDown?: (id: string, e: ReactPointerEvent<HTMLElement>) => void
  onTabMenu?: (id: string, at: { x: number; y: number }) => void
  onTabRename?: (id: string) => void
  label?: string
}

function tabElementIn(root: HTMLElement | null, id: string): HTMLElement | null {
  const el = root?.querySelector(`[data-tab-id="${id.replace(/["\\]/g, '\\$&')}"]`)
  return el instanceof HTMLElement ? el : null
}

function shownWhole(row: HTMLElement, tab: HTMLElement): boolean {
  return (
    tab.offsetLeft >= row.scrollLeft - EDGE_SLACK_PX
    && tab.offsetLeft + tab.offsetWidth <= row.scrollLeft + row.clientWidth + EDGE_SLACK_PX
  )
}

export function revealOffset(
  tab: { left: number; width: number; first: boolean; last: boolean },
  row: { scroll: number; width: number },
): number {
  const right = tab.left + tab.width
  if (tab.left < row.scroll - EDGE_SLACK_PX) return Math.max(0, tab.left - (tab.first ? 0 : REVEAL_PEEK_PX))
  if (right > row.scroll + row.width + EDGE_SLACK_PX) {
    return Math.min(tab.left, right - row.width + (tab.last ? 0 : REVEAL_PEEK_PX))
  }
  return row.scroll
}

function reveal(row: HTMLElement, tab: HTMLElement, animated: boolean): void {
  const to = revealOffset(
    {
      left: tab.offsetLeft,
      width: tab.offsetWidth,
      first: tab.previousElementSibling === null,
      last: tab.nextElementSibling === null,
    },
    { scroll: row.scrollLeft, width: row.clientWidth },
  )
  if (to === row.scrollLeft) return
  if (animated && currentMotionTier() === 'standard') return glideTo(row, to)
  stopGlide(row)
  row.scrollLeft = to
}

function markEdges(row: HTMLElement, tab: HTMLElement | null): void {
  const max = row.scrollWidth - row.clientWidth
  const end = row.scrollLeft + row.clientWidth
  const holdsStart = tab !== null && Math.abs(tab.offsetLeft - row.scrollLeft) <= EDGE_SLACK_PX
  const holdsEnd = tab !== null && Math.abs(tab.offsetLeft + tab.offsetWidth - end) <= EDGE_SLACK_PX
  row.toggleAttribute('data-overflow-start', row.scrollLeft > EDGE_SLACK_PX && !holdsStart)
  row.toggleAttribute('data-overflow-end', row.scrollLeft < max - EDGE_SLACK_PX && !holdsEnd)
}

function fitShrinkable(bar: HTMLElement, row: HTMLElement): void {
  bar.removeAttribute('data-tight')
  const tab = row.querySelector<HTMLElement>('[data-tab-shrink]:not([data-tab-untitled])')
  if (!tab) return
  const closeMin = Number.parseFloat(getComputedStyle(bar).getPropertyValue('--tab-shrink-close-min'))
  if (tab.offsetWidth < closeMin) bar.setAttribute('data-tight', '')
}

export function Tabs({
  items,
  activeId,
  onSelect,
  onClose,
  onTabPointerDown,
  onTabMenu,
  onTabRename,
  face = 'text',
  label,
}: TabsProps) {
  const bar = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const pressedActive = useRef<string | null>(null)
  const revealedAt = useRef(Number.NEGATIVE_INFINITY)
  const shownId = useRef<string | null>(null)
  const active = useRef(activeId)
  active.current = activeId
  useRoving(bar, { axis: 'horizontal' })

  const read = useCallback(() => {
    const el = row.current
    if (!el) return
    const tab = active.current === null ? null : tabElementIn(el, active.current)
    markEdges(el, tab)
    shownId.current = tab !== null && shownWhole(el, tab) ? active.current : null
  }, [])

  const refit = useCallback(() => {
    const el = row.current
    if (!el || !bar.current) return
    const keep = shownId.current !== null && shownId.current === active.current
    fitShrinkable(bar.current, el)
    const tab = active.current === null ? null : tabElementIn(el, active.current)
    const moving = performance.now() - revealedAt.current < REVEAL_SETTLE_MS
    if (tab && (keep || moving)) reveal(el, tab, moving)
    read()
  }, [read])

  useEffect(() => {
    const el = row.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.deltaX !== 0) stopGlide(el)
      if (e.deltaX !== 0 || e.deltaY === 0) return
      if (el.scrollWidth - el.clientWidth <= 0) return
      stopGlide(el)
      el.scrollLeft += e.deltaY
      e.preventDefault()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('scroll', read, { passive: true })
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(refit) : null
    ro?.observe(el)
    const room = bar.current?.parentElement
    if (room) ro?.observe(room)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('scroll', read)
      ro?.disconnect()
      stopGlide(el)
    }
  }, [read, refit])

  useLayoutEffect(refit, [items, refit])

  const mounted = useRef(false)
  useLayoutEffect(() => {
    const first = !mounted.current
    mounted.current = true
    if (activeId === null || !row.current) return
    const tab = tabElementIn(row.current, activeId)
    if (!tab) return
    if (!first) revealedAt.current = performance.now()
    reveal(row.current, tab, !first)
    read()
    tab.setAttribute('data-tab-fresh', '')
    const settled = window.setTimeout(() => tab.removeAttribute('data-tab-fresh'), TAB_CLOSE_GUARD_MS)
    return () => {
      window.clearTimeout(settled)
      tab.removeAttribute('data-tab-fresh')
    }
  }, [activeId, read])

  const prevLabels = useRef(new Map<string, string>())
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    const prev = prevLabels.current
    const next = new Map<string, string>()
    for (const tab of items) {
      const was = prev.get(tab.id)
      next.set(tab.id, tab.label)
      if (was === undefined || was.trim() !== '' || tab.label.trim() === '') continue
      const node = tabElementIn(el, tab.id)
      if (!node) continue
      node.setAttribute('data-tab-appear', '')
      node.addEventListener('animationend', () => node.removeAttribute('data-tab-appear'), { once: true })
    }
    prevLabels.current = next
  }, [items])

  const cell = (tab: TabSpec) => {
    const Icon = tab.icon ? resolveIcon(tab.icon) : null
    const iconNode = tab.iconNode
    const on = tab.id === activeId
    const untitled = tab.label.trim() === ''
    const closable = onClose && tab.closable !== false
    const renamable = Boolean(tab.renamable && onTabRename) && !untitled
    const name = (
      <span className={s.label} data-tab-label="">
        {tab.label}
      </span>
    )
    const wholeTip = face === 'icon' ? tab.label : tab.shrink ? <TabTip label={tab.label} tip={tab.tip} /> : null
    const tabEl = (
      <div
        key={tab.id}
        className={s.tab}
        role="tab"
        aria-selected={on}
        aria-label={face === 'icon' || tab.shrink ? tab.label : undefined}
        data-tab-id={tab.id}
        data-tab-slots={tab.slots && tab.slots > 1 ? String(tab.slots) : undefined}
        data-tab-full={tab.full ? '' : undefined}
        data-tab-shrink={tab.shrink && face === 'text' ? '' : undefined}
        data-tab-untitled={untitled ? '' : undefined}
        data-tab-preview={tab.preview ? '' : undefined}
        data-tab-renamable={renamable ? '' : undefined}
        data-roving-item
        tabIndex={on ? 0 : -1}
        onClick={() => {
          const wasActive = pressedActive.current === tab.id
          pressedActive.current = null
          if (renamable && wasActive) onTabRename?.(tab.id)
          else onSelect(tab.id)
        }}
        onAuxClick={(e: ReactMouseEvent<HTMLElement>) => {
          if (e.button !== 1 || !closable) return
          e.preventDefault()
          onClose(tab.id)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            if (renamable && on) onTabRename?.(tab.id)
            else onSelect(tab.id)
            return
          }
          if (closable && (e.key === 'Delete' || e.key === 'Backspace')) {
            e.preventDefault()
            onClose(tab.id)
            return
          }
          if (onTabMenu && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
            e.preventDefault()
            const box = e.currentTarget.getBoundingClientRect()
            onTabMenu(tab.id, { x: Math.round(box.left), y: Math.round(box.bottom) })
          }
        }}
        onPointerDown={(e) => {
          pressedActive.current = on && !(e.button > 0) ? tab.id : null
          onTabPointerDown?.(tab.id, e)
        }}
        onContextMenu={
          onTabMenu
            ? (e) => {
                e.preventDefault()
                onTabMenu(tab.id, { x: e.clientX, y: e.clientY })
              }
            : undefined
        }
      >
        <span className={s.main}>
          {iconNode !== undefined ? (
            <span className={s.icon}>{iconNode}</span>
          ) : (
            Icon && <Icon className={s.icon} strokeWidth={1.75} aria-hidden="true" />
          )}
          {tab.tip && !wholeTip ? <Tooltip content={tab.tip}>{name}</Tooltip> : name}
          {tab.note && (
            <span className={s.note} data-tab-note="">
              {tab.note}
            </span>
          )}
          {tab.dirty && (
            <span className={s.dirty} data-tab-dirty="" aria-hidden="true">
              <StatusDot tone="warn" size="sm" />
            </span>
          )}
          {tab.preview && <span className="visually-hidden">{tab.preview}</span>}
        </span>
        {closable && (
          <span
            className={s.close}
            aria-hidden="true"
            data-tab-close=""
            onClick={(e) => {
              e.stopPropagation()
              onClose(tab.id)
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <X className={s.closeIcon} strokeWidth={2} aria-hidden="true" />
          </span>
        )}
      </div>
    )
    return wholeTip && !untitled ? (
      <Tooltip key={tab.id} content={wholeTip}>
        {tabEl}
      </Tooltip>
    ) : (
      tabEl
    )
  }

  return (
    <div
      ref={bar}
      className={s.bar}
      data-look="soft"
      data-face={face === 'icon' ? 'icon' : undefined}
      role="tablist"
      aria-label={label}
    >
      <div ref={row} className={s.row} data-tab-row="" role="presentation">
        {items.map(cell)}
      </div>
    </div>
  )
}

function TabTip({ label, tip }: { label: string; tip?: ReactNode }) {
  return (
    <span className={s.tip}>
      <span>{label}</span>
      {tip && <span className={s.tipNote}>{tip}</span>}
    </span>
  )
}

interface TabButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  readonly icon: string
  readonly text: string
}

export const TabButton = forwardRef<HTMLButtonElement, TabButtonProps>(function TabButton({ icon, text, ...rest }, ref) {
  const Icon = resolveIcon(icon)
  return (
    <ButtonBase ref={ref} className={`${s.tab} ${s.button}`} {...rest}>
      <span className={s.main}>
        <Icon className={s.icon} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.label}>{text}</span>
        <ChevronDown className={s.caret} strokeWidth={1.75} aria-hidden="true" />
      </span>
    </ButtonBase>
  )
})
