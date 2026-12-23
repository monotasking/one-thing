import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode, UIEvent } from 'react'
import { useListSelection } from './a11y/list-selection'
import { scrollToShow, virtualRange } from './virtual-range'
import s from './VirtualList.module.css'

export interface VirtualRow {
  readonly key: string
  readonly selected?: boolean
  readonly depth?: number
  readonly open?: boolean
  readonly tone?: string
  readonly data?: Readonly<Record<`data-${string}`, string | undefined>>
  readonly content: ReactNode
}

export interface VirtualListProps {
  role: 'listbox' | 'tree'
  label: string
  count: number
  rowHeight: number
  active: number
  row: (index: number) => VirtualRow
  onActiveChange: (index: number) => void
  onPick: (index: number, target: Element | null) => void
  onFold?: (index: number, open: boolean) => void
  onMenu?: (index: number, at: { clientX: number; clientY: number }) => void
  onNearEnd?: () => void
  className?: string
  testId?: string
}

const FOLD_KEYS: Readonly<Record<string, boolean>> = { ArrowLeft: false, ArrowRight: true }

function indexAt(target: EventTarget | null): number | null {
  const row = target instanceof Element ? target.closest('[data-virtual-index]') : null
  return row === null ? null : Number(row.getAttribute('data-virtual-index'))
}

export function VirtualList({ role, label, count, rowHeight, active, row, onActiveChange, onPick, onFold, onMenu, onNearEnd, className, testId }: VirtualListProps) {
  const baseId = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState(0)
  const selection = useListSelection({ count, active: Math.max(active, 0), onActiveChange, homeEnd: true, scrollBlock: null })

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => setViewport(list.clientHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const list = listRef.current
    if (!list || active < 0) return
    const next = scrollToShow(active, rowHeight, list.scrollTop, list.clientHeight)
    if (next !== null && list.clientHeight > 0) list.scrollTop = next
  }, [active, rowHeight])

  const range = virtualRange(count, rowHeight, scrollTop, viewport)

  useEffect(() => {
    if (count > 0 && range.end >= count) onNearEnd?.()
  }, [count, range.end, onNearEnd])

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => setScrollTop(event.currentTarget.scrollTop), [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || count === 0) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (active >= 0) onPick(active, null)
      return
    }
    const open = FOLD_KEYS[event.key]
    if (open !== undefined && active >= 0 && row(active).open === !open) {
      event.preventDefault()
      onFold?.(active, open)
      return
    }
    if (active < 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      onActiveChange(0)
      return
    }
    if (selection.handleKey(event.key)) event.preventDefault()
  }

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const index = indexAt(event.target)
    if (index === null) return
    onActiveChange(index)
    onPick(index, event.target as Element)
  }

  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (!onMenu) return
    event.preventDefault()
    const index = indexAt(event.target)
    if (index !== null) {
      onMenu(index, event)
      return
    }
    const box = document.getElementById(`${baseId}-${active}`)?.getBoundingClientRect()
    if (event.detail === 0 && box) onMenu(active, { clientX: box.left + rowHeight, clientY: box.bottom })
  }

  const rows = Array.from({ length: range.end - range.start }, (_, offset) => range.start + offset)

  return (
    <div
      ref={listRef}
      className={className ? `${s.list} ${className}` : s.list}
      style={{ '--virtual-row-h': `${rowHeight}px` } as CSSProperties}
      role={role}
      aria-label={label}
      aria-activedescendant={active >= range.start && active < range.end ? `${baseId}-${active}` : undefined}
      tabIndex={0}
      data-testid={testId}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      <div className={s.space} role="presentation" style={{ height: count * rowHeight }}>
        <div className={s.shown} role="presentation" style={{ transform: `translateY(${range.start * rowHeight}px)` }}>
          {rows.map((index) => {
            const one = row(index)
            return (
              <div
                key={one.key}
                id={`${baseId}-${index}`}
                className={s.row}
                role={role === 'tree' ? 'treeitem' : 'option'}
                aria-selected={one.selected ?? false}
                aria-level={role === 'tree' ? (one.depth ?? 0) + 1 : undefined}
                aria-expanded={one.open}
                aria-setsize={role === 'listbox' ? count : undefined}
                aria-posinset={role === 'listbox' ? index + 1 : undefined}
                style={{ '--depth': one.depth ?? 0 } as CSSProperties}
                data-virtual-index={index}
                data-active={index === active ? 'true' : undefined}
                data-tone={one.tone}
                {...one.data}
              >
                {one.content}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
