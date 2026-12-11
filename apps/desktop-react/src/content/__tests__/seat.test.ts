import { describe, expect, it } from 'vitest'
import { SEAT_LINES, SEAT_MIN_LINES, seatHeight } from '../seat'


const LINE = 22.4
const MIN = LINE * SEAT_MIN_LINES
const CAP = LINE * SEAT_LINES

const BASE = {
  viewportHeight: 760,
  sendLine: 24,
  reserveBelow: 100,
  lineHeight: LINE,
}

describe('座位几何', () => {
  it('① 常态:起手那一格减掉这一轮已经长了多高', () => {
    expect(seatHeight({ ...BASE, userHeight: 40, tailHeight: 40 })).toBeCloseTo(CAP, 5)
    expect(seatHeight({ ...BASE, userHeight: 40, tailHeight: 140 })).toBeCloseTo(CAP - 100, 5)
  })

  it('② 起手六行封顶:地再空也只留六行(09-21 用户裁定)', () => {
    expect(seatHeight({ ...BASE, userHeight: 40, tailHeight: 40 })).toBeCloseTo(CAP, 5)
    expect(seatHeight({ ...BASE, viewportHeight: 1600, userHeight: 40, tailHeight: 40 })).toBeCloseTo(CAP, 5)
    expect(seatHeight({ ...BASE, userHeight: 536, tailHeight: 536 })).toBeCloseTo(100, 5)
  })

  it('① 长满就归零,不会变成负数(之后退役为普通跟底)', () => {
    expect(seatHeight({ ...BASE, userHeight: 40, tailHeight: 40 + CAP })).toBe(0)
    expect(seatHeight({ ...BASE, userHeight: 40, tailHeight: 5000 })).toBe(0)
  })

  it('③ 三行下限:气泡快把地占满时,起手仍留三行', () => {
    expect(seatHeight({ ...BASE, userHeight: 600, tailHeight: 600 })).toBeCloseTo(MIN, 5)
    expect(seatHeight({ ...BASE, userHeight: 600, tailHeight: 600 + MIN })).toBe(0)
  })

  it('④ 视口太矮:能用的地连三行都不到 → 答 0(退化为今天的落底 + 跟随)', () => {
    expect(seatHeight({ ...BASE, viewportHeight: 150, userHeight: 40, tailHeight: 40 })).toBe(0)
    expect(seatHeight({ ...BASE, reserveBelow: 700, userHeight: 40, tailHeight: 40 })).toBe(0)
    expect(
      seatHeight({ viewportHeight: 0, sendLine: 0, reserveBelow: 0, lineHeight: 0, userHeight: 0, tailHeight: 0 }),
    ).toBe(0)
  })

  it('⑤ 自己那条比视口还高:座位取下限', () => {
    expect(seatHeight({ ...BASE, userHeight: 2000, tailHeight: 2000 })).toBeCloseTo(MIN, 5)
  })

  it('读数里混进 NaN 时当 0 算,不把 NaN 写到样式上', () => {
    expect(seatHeight({ ...BASE, userHeight: Number.NaN, tailHeight: 40 })).toBeCloseTo(CAP - 40, 5)
    expect(seatHeight({ ...BASE, lineHeight: Number.NaN, userHeight: 40, tailHeight: 40 })).toBe(0)
  })
})
