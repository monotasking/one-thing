import { describe, expect, it } from 'vitest'
import { Glide } from '../glide'
import { FakeScrollPort } from '../scroll-port'
import { FakeFrames } from '../slide'

const FRAME = 1000 / 120
const ROW = 26
const ROOM = ROW * 6

function setup(returnMs = 320) {
  const port = new FakeScrollPort({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 })
  const frames = new FakeFrames()
  const glide = new Glide(port, { frames, roomPx: () => ROOM, returnMs: () => returnMs, onStep: () => {} })
  const grow = (px: number) => {
    port.geometry.scrollHeight += px
    glide.wake()
  }
  return { port, frames, glide, grow }
}

describe('跟随缓冲', () => {
  it('长一行不会一帧跳完,而是分多帧滑到底再停', () => {
    const { port, frames, glide, grow } = setup()
    grow(ROW)
    const tops = [port.top]
    for (let i = 0; i < 120 && glide.running; i += 1) {
      frames.tick(FRAME)
      tops.push(port.top)
    }
    const moves = tops.slice(1).map((top, i) => top - tops[i]!)
    expect(Math.max(...moves)).toBeLessThan(ROW / 3)
    expect(Math.min(...moves)).toBeGreaterThanOrEqual(0)
    expect(port.gapNow()).toBe(0)
    expect(glide.running).toBe(false)
    expect(frames.pending).toBe(0)
  })

  it('每秒一千多像素的快流:每帧移动平稳,而且落后不超过六行', () => {
    const { port, frames, grow } = setup()
    const moves: number[] = []
    let worstGap = 0
    for (let i = 0; i < 480; i += 1) {
      if (i % 6 === 0) grow(ROW * 2)
      const before = port.top
      frames.tick(FRAME)
      if (i > 120) {
        moves.push(port.top - before)
        worstGap = Math.max(worstGap, port.gapNow())
      }
    }
    expect(Math.max(...moves)).toBeLessThan(ROW)
    expect(Math.min(...moves)).toBeGreaterThan(0)
    expect(worstGap).toBeLessThan(ROOM)
  })

  it('掉了一帧也不一次补两帧的路', () => {
    const { port, frames, grow } = setup()
    let usual = 0
    for (let i = 0; i < 240; i += 1) {
      if (i % 6 === 0) grow(ROW * 2)
      const before = port.top
      frames.tick(FRAME)
      if (i > 120) usual = Math.max(usual, port.top - before)
    }
    const before = port.top
    frames.tick(FRAME * 3)
    expect(port.top - before).toBeLessThan(usual * 1.5)
  })

  it('用户往上拨,当帧就放手', () => {
    const { port, frames, glide, grow } = setup()
    grow(ROW * 4)
    frames.tick(FRAME)
    frames.tick(FRAME)
    port.scrollTo(port.top - 20)
    const top = port.top
    frames.tick(FRAME)
    expect(glide.running).toBe(false)
    expect(port.top).toBe(top)
  })

  it('内容变矮被浏览器夹住,不算用户上拨', () => {
    const { port, frames, glide, grow } = setup()
    grow(ROW * 4)
    frames.tick(FRAME)
    frames.tick(FRAME)
    port.geometry.scrollHeight = 990
    port.scrollTo(590)
    frames.tick(FRAME)
    expect(port.top).toBe(590)
    grow(ROW)
    frames.tick(FRAME)
    expect(glide.running).toBe(true)
  })

  it('马上要撤掉的预留高度不算进目标,撤掉时不回弹', () => {
    const port = new FakeScrollPort({ scrollHeight: 1200, clientHeight: 400, scrollTop: 700 })
    const frames = new FakeFrames()
    const vanishing = { px: 60 }
    const glide = new Glide(port, {
      frames, roomPx: () => ROOM, returnMs: () => 320, onStep: () => {}, vanishingPx: () => vanishing.px,
    })
    glide.wake()
    const tops = [port.top]
    for (let i = 0; i < 60; i += 1) {
      if (i === 30) {
        port.geometry.scrollHeight -= vanishing.px
        vanishing.px = 0
      }
      frames.tick(FRAME)
      tops.push(port.top)
    }
    expect(tops).toEqual([...tops].sort((a, b) => a - b))
    expect(port.top).toBe(740)
  })

  it('回到最新:远处先到两屏内,再在给定时间里滑到底', () => {
    const { port, frames, glide } = setup()
    port.geometry.scrollHeight = 9000
    port.scrollTo(0)
    glide.returnToBottom()
    expect(port.top).toBe(8600 - 800)
    frames.tick(FRAME)
    expect(port.gapNow()).toBeGreaterThan(400)
    for (let i = 0; i < 60; i += 1) frames.tick(FRAME)
    expect(port.gapNow()).toBe(0)
    expect(glide.running).toBe(false)
  })

  it('关掉动效时回到最新一步到底', () => {
    const { port, glide } = setup(0)
    port.scrollTo(0)
    glide.returnToBottom()
    expect(port.gapNow()).toBe(0)
    expect(glide.running).toBe(false)
  })
})
