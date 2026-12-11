import { ButtonBase } from '../../ui/ButtonBase'
import type { CodeLine } from '../code/CodeLines'
import s from './ChangesPanel.module.css'

export interface ChangeMapProps {
  lines: readonly CodeLine[]
  blocks: readonly number[]
  active: number
  onPick: (block: number) => void
}

export function ChangeMap({ lines, blocks, active, onPick }: ChangeMapProps) {
  if (blocks.length === 0 || lines.length === 0) return null

  return (
    <ButtonBase
      className={s.map}
      aria-hidden="true"
      tabIndex={-1}
      data-testid="changes-map"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        if (box.height <= 0) return
        const ratio = (event.clientY - box.top) / box.height
        onPick(nearestBlock(blocks, lines.length, ratio))
      }}
    >
      {blocks.map((at, index) => (
        <span
          key={at}
          className={markClass(lines[at]?.mark)}
          data-change-block={index}
          data-active={index === active ? 'true' : undefined}
          style={{ top: `${(at / lines.length) * 100}%` }}
        />
      ))}
    </ButtonBase>
  )
}

export function nearestBlock(
  blocks: readonly number[],
  total: number,
  ratio: number,
): number {
  const wanted = Math.max(0, Math.min(1, ratio)) * total
  let best = 0
  let bestGap = Number.POSITIVE_INFINITY
  for (let i = 0; i < blocks.length; i += 1) {
    const gap = Math.abs(blocks[i] - wanted)
    if (gap < bestGap) {
      bestGap = gap
      best = i
    }
  }
  return best
}

function markClass(mark: CodeLine['mark']): string {
  return `${s.mapTick} ${mark === 'del' ? s.mapDel : s.mapAdd}`
}
