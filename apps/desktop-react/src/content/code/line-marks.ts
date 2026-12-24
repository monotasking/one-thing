import { lineChanges } from './line-diff'

export type LineMark = 'add' | 'mod' | 'del'

export function lineMarksOf(base: readonly string[], lines: readonly string[]): ReadonlyMap<number, LineMark> {
  const marks = new Map<number, LineMark>()
  for (const { oldCount, newAt, newCount } of lineChanges(base, lines)) {
    for (let at = newAt; at < newAt + newCount; at += 1) marks.set(at, oldCount > 0 ? 'mod' : 'add')
    if (newCount === 0) marks.set(Math.min(newAt, lines.length - 1), 'del')
  }
  return marks
}
