import { describe, expect, it } from 'vitest'
import { clampFlightX } from '../ShelfToggle'

/**
 * **架子开关那颗钮「飞过去」时,快照在 x 上的单调约束**(2026-11-29)。
 *
 * 病历(判词整段在 `ShelfToggle.tsx` 的 `toggleShelfWithFlight` 上):收起那一刻
 * 顶栏左边那组钮是当场挂上的,而架子宽度还在 140ms 的过渡里 —— 目标的 x 头两帧
 * 先向右跳、再向左跑,逐帧追真值的鬼影因此 `0 → +21.8 → -17.5`(先向右 22px、
 * 下一帧掉头),屏幕上就是「顿一下」。这一条钉住修法本身。
 */
describe('鬼影的 x:只朝目标那一侧走', () => {
  it('收起(只许向左):目标先向右跳的那一帧原地不动', () => {
    expect(clampFlightX(-1, 21.8, 0)).toBe(0)
  })

  it('收起:目标开始向左之后照常跟,且不回退', () => {
    expect(clampFlightX(-1, -17.5, 0)).toBe(-17.5)
    expect(clampFlightX(-1, -12, -17.5)).toBe(-17.5)
    expect(clampFlightX(-1, -64.7, -17.5)).toBe(-64.7)
  })

  it('展开(只许向右):镜像同一条', () => {
    expect(clampFlightX(1, -9, 0)).toBe(0)
    expect(clampFlightX(1, 29, 0)).toBe(29)
    expect(clampFlightX(1, 12, 29)).toBe(29)
  })

  it('不约束那一档原样交回(右 / 下两条的钮不搬家,也不会走到飞行里)', () => {
    expect(clampFlightX(0, 21.8, 0)).toBe(21.8)
    expect(clampFlightX(0, -21.8, 0)).toBe(-21.8)
  })
})
