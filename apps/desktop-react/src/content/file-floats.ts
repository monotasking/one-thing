import { useCallback, useState } from 'react'
import { DETAIL_POPOVER_GAP } from './FileDetailPopover'


export interface Anchor {
  x: number
  y: number
}

export interface PointerLike {
  readonly clientX: number
  readonly clientY: number
}

export function anchorAtPointer(event: PointerLike): Anchor {
  return { x: event.clientX, y: event.clientY }
}

export function anchorBelow(origin: Anchor | null | undefined): Anchor {
  if (!origin) return { x: 0, y: DETAIL_POPOVER_GAP }
  return { x: origin.x, y: origin.y + DETAIL_POPOVER_GAP }
}

export interface BesideAnchor {
  get: () => DOMRect | null
  at: Anchor
}

export function anchorBeside(
  panel: () => HTMLElement | null,
  row: () => DOMRect | null,
): BesideAnchor {
  const get = (): DOMRect | null => {
    const el = panel()
    const r = row()
    if (!el || !r) return null
    const p = el.getBoundingClientRect()
    const gap = Number.parseFloat(getComputedStyle(el).getPropertyValue('--sp-1')) || 0
    const left = p.left - gap
    const right = p.right + gap
    const rect = {
      left,
      right,
      top: r.top,
      bottom: r.bottom,
      width: right - left,
      height: r.bottom - r.top,
      x: left,
      y: r.top,
    }
    return { ...rect, toJSON: () => rect }
  }
  const first = get()
  return { get, at: { x: first?.right ?? 0, y: first?.top ?? 0 } }
}

export interface FileFloats {
  menuAt: Anchor | null
  detailAt: Anchor | null
  openMenuAt: (event: PointerLike) => void
  openDetailAt: (origin: Anchor | null) => void
  closeMenu: () => void
  closeDetail: () => void
}

export function useFileFloats(): FileFloats {
  const [menuAt, setMenuAt] = useState<Anchor | null>(null)
  const [detailAt, setDetailAt] = useState<Anchor | null>(null)

  const openMenuAt = useCallback((event: PointerLike) => {
    setMenuAt(anchorAtPointer(event))
  }, [])
  const openDetailAt = useCallback((origin: Anchor | null) => {
    setDetailAt(anchorBelow(origin))
  }, [])
  const closeMenu = useCallback(() => setMenuAt(null), [])
  const closeDetail = useCallback(() => setDetailAt(null), [])

  return { menuAt, detailAt, openMenuAt, openDetailAt, closeMenu, closeDetail }
}
