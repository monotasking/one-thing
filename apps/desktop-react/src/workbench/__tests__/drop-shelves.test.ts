import { describe, expect, it } from 'vitest'
import { dropTargetAt } from '../drop'
import type { DropGeometry } from '../drop'

const W = 1400
const H = 900
const BOTTOM = 300
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height })
const geo: DropGeometry = {
  window: rect(0, 0, W, H),
  bottomInset: BOTTOM,
  shelves: ['left', 'bottom'],
  leaves: [
    { region: 'edge:left', leafId: 'L', rect: rect(0, 52, 300, H - BOTTOM - 52) },
    { region: 'center', leafId: 'C', rect: rect(300, 52, W - 300, H - BOTTOM - 52) },
    { region: 'edge:bottom', leafId: 'B', rect: rect(0, H - BOTTOM, W, BOTTOM) },
  ],
}
const at = (x: number, y: number) => dropTargetAt({ x, y }, geo, { dragged: { id: 'x', slots: 1 } })

describe('往架子上放', () => {
  it('正文中间 = 放进这条架子,不是分屏', () => {
    expect(at(150, 320)).toMatchObject({ kind: 'open', leafId: 'L' })
    expect(at(700, H - 150)).toMatchObject({ kind: 'open', leafId: 'B' })
  })

  it('贴着正文的边 = 分屏,四个方向都行', () => {
    expect(at(20, H - 150)).toMatchObject({ kind: 'split', leafId: 'B', side: 'left' })
    expect(at(700, H - 20)).toMatchObject({ kind: 'split', leafId: 'B', side: 'bottom' })
    expect(at(150, H - BOTTOM - 20)).toMatchObject({ kind: 'split', leafId: 'L', side: 'bottom' })
  })

  it('右边缘的落点停在下架子上沿:再往下就是下架子自己', () => {
    expect(at(W - 5, 300)).toEqual({ kind: 'edge', side: 'right' })
    expect(at(W - 5, H - 150)).toMatchObject({ leafId: 'B' })
  })
})
