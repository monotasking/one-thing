import type { CSSProperties } from 'react'
import { useSnapSide } from './snap-hint'
import { useStageStore } from '../stage/store'
import { edgeExtentAfterDrop } from '../workbench/drop-commit'
import type { ShelfSide } from '../stage/types'
import s from './SnapHint.module.css'

const SIDE_CLASS: Record<ShelfSide, string> = {
  left: s.left,
  right: s.right,
  bottom: s.bottom,
}

export function SnapHint() {
  const side = useSnapSide()
  useStageStore((st) => (side ? st.shelves[side] : null))
  if (!side) return null
  const extent = Math.round(edgeExtentAfterDrop(side))
  return (
    <div
      className={`${s.film} ${SIDE_CLASS[side]}`}
      style={{ '--snap-film': `${extent}px` } as CSSProperties}
      data-snap-hint={side}
      aria-hidden="true"
    />
  )
}
