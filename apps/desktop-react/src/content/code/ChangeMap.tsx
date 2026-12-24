import type { PointerEvent } from 'react'
import s from './ChangeMap.module.css'

export interface MapMark {
  readonly at: number
  readonly count: number
  readonly tone: 'add' | 'mod' | 'del' | null
}

interface ChangeMapProps {
  readonly marks: readonly MapMark[]
  readonly rows: number
  readonly seen: { readonly from: number; readonly size: number } | null
  readonly onPoint: (ratio: number) => void
}

const percent = (part: number, whole: number): string => `${whole > 0 ? (part / whole) * 100 : 0}%`

export function ChangeMap({ marks, rows, seen, onPoint }: ChangeMapProps) {
  const pointAt = (event: PointerEvent<HTMLDivElement>) => {
    const { top, height } = event.currentTarget.getBoundingClientRect()
    if (height > 0) onPoint((event.clientY - top) / height)
  }
  return (
    <div
      className={s.map}
      aria-hidden="true"
      data-testid="change-map"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture?.(event.pointerId)
        pointAt(event)
      }}
      onPointerMove={(event) => event.buttons === 1 && pointAt(event)}
    >
      {marks.map(({ at, count, tone }, index) => (
        <i key={index} data-tone={tone} style={{ top: percent(at, rows), height: percent(count, rows) }} />
      ))}
      {seen && <b style={{ top: percent(seen.from, 1), height: percent(seen.size, 1) }} />}
    </div>
  )
}
