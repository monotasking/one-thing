import { GRAPH_MAX_LANES } from './git-graph'
import type { GraphRow, GraphStroke } from './git-graph'
import s from './GitPanel.module.css'

export const GIT_ROW_H = 28

const LANE_W = 12
const LEAD = 7
const DOT_Y = GIT_ROW_H / 2

const laneX = (lane: number): number => LEAD + Math.min(lane, GRAPH_MAX_LANES - 1) * LANE_W
const inkOf = (color: number): string => `var(--git-lane-${color})`

function Stroke({ stroke, d }: { stroke: GraphStroke; d: string }) {
  return <path className={s.stroke} d={d} stroke={inkOf(stroke.color)} data-dashed={stroke.dashed || undefined} />
}

function bend(from: number, to: number, top: number, bottom: number): string {
  if (from === to) return `M${from} ${top}V${bottom}`
  const span = bottom - top
  return `M${from} ${top}C${from} ${top + span * 0.8} ${to} ${top + span * 0.2} ${to} ${bottom}`
}

export type CommitMark = 'commit' | 'head' | 'worktree'

export function CommitGraph({ row, mark }: { row: GraphRow; mark: CommitMark }) {
  const x = laneX(row.lane)
  const ink = inkOf(row.color)
  return (
    <svg className={s.graph} width={Math.min(row.lanes, GRAPH_MAX_LANES) * LANE_W + 2} height={GIT_ROW_H} aria-hidden="true">
      {row.through.map((stroke) => (
        <Stroke key={`through${stroke.from}`} stroke={stroke} d={bend(laneX(stroke.from), laneX(stroke.to), 0, GIT_ROW_H)} />
      ))}
      {row.above.map((stroke) => (
        <Stroke key={`above${stroke.from}`} stroke={stroke} d={bend(laneX(stroke.from), x, 0, DOT_Y)} />
      ))}
      {row.below.map((stroke) => (
        <Stroke key={`below${stroke.to}`} stroke={stroke} d={bend(x, laneX(stroke.to), DOT_Y, GIT_ROW_H)} />
      ))}
      <circle className={s.node} data-mark={mark} cx={x} cy={DOT_Y} r={mark === 'head' ? 4.5 : 3.75} fill={ink} stroke={ink} />
    </svg>
  )
}
