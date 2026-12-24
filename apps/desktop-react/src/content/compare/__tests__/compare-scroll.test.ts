import { describe, expect, it } from 'vitest'
import { editsBetween, layoutCompare } from '../compare-layout'
import { contentHeight, joinPath, scrollToBand, shiftsAt } from '../compare-scroll'

const ROW = 20
const VIEW = 400
const before = Array.from({ length: 100 }, (_, index) => `line ${index}`)
const after = [...before.slice(0, 40), ...Array.from({ length: 30 }, (_, index) => `new ${index}`), ...before.slice(45)]
const layout = layoutCompare({ before, after, edits: editsBetween(before, after, 'exact', false), shape: 'split', foldSame: false, opened: new Set() })
const box = { view: VIEW, content: contentHeight(layout.height, ROW, VIEW, true), row: ROW }

describe('并排滚动', () => {
  it('滚到顶两侧都在第一行,滚到底两侧都在最后一行', () => {
    expect(shiftsAt(layout.bands, 0, box)).toEqual([0, 0])
    const [left, right] = shiftsAt(layout.bands, box.content - VIEW, box)
    expect([left + before.length * ROW, right + after.length * ROW]).toEqual([VIEW, VIEW])
  })

  it('一路往下滚,两侧都只往上走,不来回跳', () => {
    let last = shiftsAt(layout.bands, 0, box)
    for (let scroll = 7; scroll <= box.content - VIEW; scroll += 7) {
      const now = shiftsAt(layout.bands, scroll, box)
      expect(now[0]).toBeLessThanOrEqual(last[0] + 1)
      expect(now[1]).toBeLessThanOrEqual(last[1] + 1)
      last = now
    }
  })

  it('跳到一处改动时,两侧的开头落在同一高度', () => {
    const [band] = layout.changes
    const [left, right] = shiftsAt(layout.bands, scrollToBand(band, box, true), box)
    expect(Math.abs(left + band.leftAt * ROW - (right + band.rightAt * ROW))).toBeLessThanOrEqual(1)
  })

  it('一侧没有行的地方,连线收成一条细缝而不是消失', () => {
    expect(joinPath(50, 50, 10, 70, 36)).toBe('M-1 49C18 49 18 10 37 10L37 70C18 70 18 51 -1 51Z')
  })
})
