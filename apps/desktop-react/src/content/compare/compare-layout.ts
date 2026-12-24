import { lineChanges } from '../code/line-diff'
import type { LineChange } from '../code/line-diff'

export type ChangeTone = 'add' | 'mod' | 'del'
export type CompareShape = 'split' | 'merged' | 'whole'
export type SpaceRule = 'exact' | 'ends' | 'all'

export interface TextRow {
  readonly kind: 'text'
  readonly side: 'before' | 'after'
  readonly before: number | null
  readonly after: number | null
  readonly tone: ChangeTone | null
  readonly change: number | null
  readonly opens: boolean
  readonly closes: boolean
}

export interface FoldRow {
  readonly kind: 'fold'
  readonly id: number
  readonly count: number
  readonly inside: string
}

export type CompareRow = TextRow | FoldRow

export interface Band {
  readonly top: number
  readonly height: number
  readonly leftAt: number
  readonly leftCount: number
  readonly rightAt: number
  readonly rightCount: number
  readonly tone: ChangeTone | null
  readonly fold: boolean
}

export interface CompareLayout {
  readonly left: readonly CompareRow[]
  readonly right: readonly CompareRow[]
  readonly merged: readonly CompareRow[]
  readonly bands: readonly Band[]
  readonly changes: readonly Band[]
  readonly edits: readonly LineChange[]
  readonly height: number
}

export interface CompareInput {
  readonly before: readonly string[]
  readonly after: readonly string[]
  readonly edits: readonly LineChange[]
  readonly shape: CompareShape
  readonly foldSame: boolean
  readonly opened: ReadonlySet<number>
}

const KEPT_LINES = 3
const LEAST_FOLDED = 3
const NAMES_A_BLOCK = /^(export |function |const \w+ = |class |describe|\.[\w-]+.*\{|#{1,3} |def |func |fn |pub |interface |type )/

const SPACE_RULES: Readonly<Record<SpaceRule, (line: string) => string>> = {
  exact: (line) => line,
  ends: (line) => line.trim(),
  all: (line) => line.replace(/\s/g, ''),
}

export function editsBetween(before: readonly string[], after: readonly string[], rule: SpaceRule, cutShort: boolean): LineChange[] {
  const edits = lineChanges(before.map(SPACE_RULES[rule]), after.map(SPACE_RULES[rule]))
  const last = edits.at(-1)
  const reachesEnd = last !== undefined && (last.oldAt + last.oldCount === before.length || last.newAt + last.newCount === after.length)
  return cutShort && reachesEnd ? edits.slice(0, -1) : edits
}

export const toneOf = (edit: LineChange): ChangeTone => (edit.oldCount === 0 ? 'add' : edit.newCount === 0 ? 'del' : 'mod')

function blockName(lines: readonly string[], from: number, to: number): string {
  for (let index = to - 1; index >= from; index -= 1) {
    if (NAMES_A_BLOCK.test(lines[index])) return lines[index].replace(/\s*[{(:]\s*$/, '')
  }
  return ''
}

export function layoutCompare({ before, after, edits, shape, foldSame, opened }: CompareInput): CompareLayout {
  const left: CompareRow[] = []
  const right: CompareRow[] = []
  const merged: CompareRow[] = []
  const bands: Band[] = []
  const changes: Band[] = []
  let splitTop = 0

  const band = (leftCount: number, rightCount: number, tone: ChangeTone | null, fold: boolean): Band => {
    const mergedCount = tone === null ? rightCount : leftCount + rightCount
    const height = shape === 'split' ? Math.max(leftCount, rightCount) : mergedCount
    const placed: Band = {
      top: shape === 'split' ? splitTop : merged.length - mergedCount,
      height,
      leftAt: left.length - leftCount,
      leftCount,
      rightAt: right.length - rightCount,
      rightCount,
      tone,
      fold,
    }
    splitTop += height
    bands.push(placed)
    return placed
  }

  const same = (beforeAt: number, afterAt: number, count: number) => {
    if (count <= 0) return
    for (let step = 0; step < count; step += 1) {
      const row = { kind: 'text', before: beforeAt + step, after: afterAt + step, tone: null, change: null, opens: false, closes: false } as const
      left.push({ ...row, side: 'before' })
      right.push({ ...row, side: 'after' })
      merged.push({ ...row, side: 'after' })
    }
    band(count, count, null, false)
  }

  const between = (beforeAt: number, afterAt: number, count: number) => {
    const head = afterAt === 0 ? 0 : KEPT_LINES
    const tail = afterAt + count === after.length ? 0 : KEPT_LINES
    const hidden = count - head - tail
    if (shape === 'whole' || !foldSame || hidden < LEAST_FOLDED || opened.has(afterAt)) return same(beforeAt, afterAt, count)
    same(beforeAt, afterAt, head)
    const inside = tail === 0 ? '' : blockName(after, afterAt + head, afterAt + head + hidden)
    const row: FoldRow = { kind: 'fold', id: afterAt, count: hidden, inside }
    for (const rows of [left, right, merged]) rows.push(row)
    band(1, 1, null, true)
    same(beforeAt + head + hidden, afterAt + head + hidden, tail)
  }

  const changed = (edit: LineChange, change: number) => {
    const tone = toneOf(edit)
    const rowsOf = (side: 'before' | 'after', at: number, count: number, mergedTone: ChangeTone) => {
      for (let step = 0; step < count; step += 1) {
        const row = {
          kind: 'text',
          side,
          before: side === 'before' ? at + step : null,
          after: side === 'after' ? at + step : null,
          change: shape === 'whole' ? null : change,
          opens: step === 0,
          closes: step === count - 1,
        } as const
        const shown = (shownTone: ChangeTone) => ({ ...row, tone: shape === 'whole' ? null : shownTone })
        ;(side === 'before' ? left : right).push(shown(tone))
        merged.push(shown(mergedTone))
      }
    }
    rowsOf('before', edit.oldAt, edit.oldCount, 'del')
    rowsOf('after', edit.newAt, edit.newCount, 'add')
    const placed = band(edit.oldCount, edit.newCount, tone, false)
    if (shape !== 'whole') changes.push(placed)
  }

  let beforeAt = 0
  let afterAt = 0
  edits.forEach((edit, index) => {
    between(beforeAt, afterAt, edit.newAt - afterAt)
    changed(edit, index)
    beforeAt = edit.oldAt + edit.oldCount
    afterAt = edit.newAt + edit.newCount
  })
  between(beforeAt, afterAt, Math.min(before.length - beforeAt, after.length - afterAt))

  return { left, right, merged, bands, changes, edits, height: shape === 'split' ? splitTop : merged.length }
}

export function changeAtLine(edits: readonly LineChange[], line: number): number | null {
  const at = edits.findIndex((edit) => line - 1 >= edit.newAt && line - 1 < edit.newAt + Math.max(1, edit.newCount))
  if (at >= 0) return at
  const next = edits.findIndex((edit) => edit.newAt >= line - 1)
  if (next >= 0) return next
  return edits.length > 0 ? edits.length - 1 : null
}
