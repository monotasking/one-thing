import { describe, expect, it, vi } from 'vitest'
import { PaceBuffer, PACE_TICK_MS, safeSlice, type PaceClock } from '../pace-buffer'

/**
 * 节奏缓冲的账:到达多少字、多久之后屏幕上有多少字。
 *
 * 全部走手动时钟 —— 「50ms 一结算」这件事在这里是**可以逐帧数的**,不必等真时间,
 * 也不会因为 CI 的调度抖动变成偶发红。
 */

class FakeClock implements PaceClock {
  private t = 0
  private nextId = 1
  private readonly timers = new Map<number, { at: number; fn: () => void }>()
  private readonly frames = new Map<number, () => void>()

  now(): number {
    return this.t / 1000
  }

  setTimer(fn: () => void, ms: number): number {
    const id = this.nextId++
    this.timers.set(id, { at: this.t + ms, fn })
    return id
  }

  clearTimer(id: number): void {
    this.timers.delete(id)
  }

  requestFrame(fn: () => void): number {
    const id = this.nextId++
    this.frames.set(id, fn)
    return id
  }

  cancelFrame(id: number): void {
    this.frames.delete(id)
  }

  advance(ms: number): void {
    const end = this.t + ms
    for (;;) {
      let dueId: number | undefined
      let dueAt = Infinity
      for (const [id, timer] of this.timers) {
        if (timer.at <= end && timer.at < dueAt) {
          dueAt = timer.at
          dueId = id
        }
      }
      if (dueId === undefined) break
      const timer = this.timers.get(dueId)!
      this.timers.delete(dueId)
      this.t = timer.at
      timer.fn()
    }
    this.t = end
    const frames = [...this.frames.values()]
    this.frames.clear()
    for (const frame of frames) frame()
  }
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

describe('第一次到达:已有的字不倒回去重放', () => {
  it('挂载时文本已经有一段,它整份当场显示', () => {
    const buffer = new PaceBuffer({ clock: new FakeClock() })
    buffer.arrive('已经流到这里的一段字')
    expect(buffer.getSnapshot()).toBe('已经流到这里的一段字')
  })

  it('挂载时是空的,之后长出来的字才排队', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    buffer.arrive('')
    buffer.arrive('a'.repeat(200))
    // 到达当拍只记 lastDrain,不放字。
    expect(buffer.getSnapshot()).toBe('')
    clock.advance(100)
    const early = buffer.getSnapshot().length
    expect(early).toBeGreaterThan(0)
    expect(early).toBeLessThan(60)
    clock.advance(3000)
    expect(buffer.getSnapshot()).toBe('a'.repeat(200))
  })
})

describe('突发被摊平:一次到 200 字,不会一帧全上屏', () => {
  it('半秒时仍明显落后,三秒时排空', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    buffer.arrive('')
    buffer.arrive('b'.repeat(200))
    clock.advance(500)
    const half = buffer.getSnapshot().length
    expect(half).toBeGreaterThan(20)
    expect(half).toBeLessThan(160)
    clock.advance(PACE_TICK_MS * 2)
    expect(buffer.getSnapshot().length).toBeGreaterThanOrEqual(half)
    clock.advance(3000)
    expect(buffer.getSnapshot()).toBe('b'.repeat(200))
  })

  it('到达是分片的时候,屏幕始终是全文的前缀', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    buffer.arrive('')
    let source = ''
    for (let i = 0; i < 20; i += 1) {
      source += '第' + i + '段。'
      buffer.arrive(source)
      clock.advance(60)
      expect(source.startsWith(buffer.getSnapshot())).toBe(true)
    }
    clock.advance(5000)
    expect(buffer.getSnapshot()).toBe(source)
  })
})

describe('换了一份文本 / 关掉缓冲:整份立即显示', () => {
  it('重试换了内容(不以旧文本开头)时不当成追加', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    buffer.arrive('旧的一段')
    buffer.arrive('旧的一段继续长')
    clock.advance(5000)
    expect(buffer.getSnapshot()).toBe('旧的一段继续长')
    buffer.arrive('全新的内容')
    expect(buffer.getSnapshot()).toBe('全新的内容')
  })

  it('换了一份**长度相同**的文本也不会拿到上一份的前缀(快照缓存按源失效)', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    buffer.arrive('abc')
    expect(buffer.getSnapshot()).toBe('abc')
    buffer.arrive('xyz')
    expect(buffer.getSnapshot()).toBe('xyz')
  })

  it('enabled=false 时一个字都不扣,余下的当场放完', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    buffer.arrive('')
    buffer.arrive('c'.repeat(100))
    clock.advance(100)
    expect(buffer.getSnapshot().length).toBeLessThan(100)
    buffer.setEnabled(false)
    expect(buffer.getSnapshot()).toBe('c'.repeat(100))
    buffer.arrive('c'.repeat(150))
    expect(buffer.getSnapshot()).toBe('c'.repeat(150))
  })
})

describe('切点不许切开关联的一对代理', () => {
  it('emoji 流的每一帧前缀都没有半个代理对', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    buffer.arrive('')
    buffer.arrive('😀😀😀😀😀😀😀😀')
    for (let i = 0; i < 40; i += 1) {
      clock.advance(20)
      expect(hasLoneSurrogate(buffer.getSnapshot())).toBe(false)
    }
  })

  it('safeSlice 在代理对中间往回让一格', () => {
    const text = 'a😀b'
    expect(safeSlice(text, 1)).toBe('a')
    expect(safeSlice(text, 2)).toBe('a')
    expect(safeSlice(text, 3)).toBe('a😀')
    expect(safeSlice(text, 99)).toBe(text)
    expect(safeSlice(text, 0)).toBe('')
  })
})

describe('订阅与拆卸', () => {
  it('每往前一格发布一次,R 次发布 R 个不同的前缀', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    const seen = new Set<string>()
    buffer.subscribe(() => seen.add(buffer.getSnapshot()))
    buffer.arrive('')
    buffer.arrive('d'.repeat(80))
    for (let i = 0; i < 60; i += 1) clock.advance(50)
    expect(seen.size).toBeGreaterThan(1)
    expect(seen.has('')).toBe(false)
    expect(buffer.getSnapshot()).toBe('d'.repeat(80))
  })

  it('dispose 之后不再回调,也不再排字', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    const listener = vi.fn()
    buffer.subscribe(listener)
    buffer.arrive('')
    buffer.arrive('e'.repeat(80))
    buffer.dispose()
    clock.advance(5000)
    expect(listener).not.toHaveBeenCalled()
  })
})
