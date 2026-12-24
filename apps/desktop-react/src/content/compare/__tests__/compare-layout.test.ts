import { describe, expect, it } from 'vitest'
import { changeAtLine, editsBetween, layoutCompare } from '../compare-layout'
import type { CompareInput, CompareRow } from '../compare-layout'

const lines = (count: number, prefix = 'line') => Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}`)

function layout(before: readonly string[], after: readonly string[], over: Partial<CompareInput> = {}) {
  return layoutCompare({ before, after, edits: editsBetween(before, after, 'exact', false), shape: 'split', foldSame: false, opened: new Set(), ...over })
}

const words = (rows: readonly CompareRow[], before: readonly string[], after: readonly string[]) =>
  rows.map((row) => {
    if (row.kind === 'fold') return `… ${row.count} ${row.inside}`.trim()
    const text = row.side === 'before' ? before[row.before ?? -1] : after[row.after ?? -1]
    return `${row.tone ?? ''}:${text}`
  })

describe('并排看改动的排法', () => {
  const before = ['a', 'b', 'c', 'd']
  const after = ['a', 'B1', 'B2', 'c', 'd', 'e']

  it('两侧各自连着排,不塞空行;多出来的行由中间那一段的高度吸收', () => {
    const shown = layout(before, after)
    expect(words(shown.left, before, after)).toEqual([':a', 'mod:b', ':c', ':d'])
    expect(words(shown.right, before, after)).toEqual([':a', 'mod:B1', 'mod:B2', ':c', ':d', 'add:e'])
    expect(shown.changes.map(({ top, height, tone }) => [top, height, tone])).toEqual([
      [1, 2, 'mod'],
      [5, 1, 'add'],
    ])
    expect(shown.height).toBe(6)
  })

  it('合并着看:改之前的在上、改之后的在下,没改的行两个行号都有', () => {
    const shown = layout(before, after, { shape: 'merged' })
    expect(words(shown.merged, before, after)).toEqual([':a', 'del:b', 'add:B1', 'add:B2', ':c', ':d', 'add:e'])
    expect(shown.merged[0]).toMatchObject({ before: 0, after: 0 })
    expect(shown.changes.map((band) => [band.top, band.height])).toEqual([
      [1, 3],
      [6, 1],
    ])
  })

  it('整个新加的文件只有一栏,不标底色,也没有「处」', () => {
    const shown = layout([], ['a', 'b'], { shape: 'whole' })
    expect(words(shown.merged, [], ['a', 'b'])).toEqual([':a', ':b'])
    expect(shown.changes).toEqual([])
  })

  it('收起没改动的行:改动上下各留三行,写着在哪个函数里;点开过的那段照旧全画', () => {
    const old = [...lines(10), 'function inner() {', ...lines(5, 'body'), 'x', ...lines(20, 'tail')]
    const now = old.map((line) => (line === 'x' ? 'y' : line))
    const folded = layout(old, now, { foldSame: true })
    expect(words(folded.right, old, now)).toEqual(['… 13 function inner()', ':body 3', ':body 4', ':body 5', 'mod:y', ':tail 1', ':tail 2', ':tail 3', '… 17'])
    const opened = layout(old, now, { foldSame: true, opened: new Set([0]) })
    expect(opened.right).toHaveLength(16 + 1 + 3 + 1)
  })

  it('空白怎么算', () => {
    const old = ['  a', 'b  c']
    const now = ['a', 'b c']
    expect(editsBetween(old, now, 'exact', false)).toHaveLength(1)
    expect(editsBetween(old, now, 'ends', false)).toEqual([{ oldAt: 1, oldCount: 1, newAt: 1, newCount: 1 }])
    expect(editsBetween(old, now, 'all', false)).toEqual([])
  })

  it('两版都只读了前面一部分时,末尾对不齐的那段不当成改动', () => {
    expect(editsBetween(['a', 'b', 'c'], ['new', 'a', 'b'], 'exact', true)).toEqual([{ oldAt: 0, oldCount: 0, newAt: 0, newCount: 1 }])
  })

  it('从文件里的一行找到它属于哪处改动,不在改动里就给后面最近的一处', () => {
    const edits = editsBetween(before, after, 'exact', false)
    expect([1, 3, 4, 6].map((line) => changeAtLine(edits, line))).toEqual([0, 0, 1, 1])
    expect(changeAtLine([], 3)).toBeNull()
  })
})
