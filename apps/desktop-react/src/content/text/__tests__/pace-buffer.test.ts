import { holdOpenMarker } from '../open-marker'
import { describe, expect, it, vi } from 'vitest'
import { PaceBuffer, PACE_TICK_MS, safeSlice, wordCut, type PaceClock } from '../pace-buffer'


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

const ARTICLE = '登录页白屏的原因找到了,接口返回四零一时没有报错,而是悄悄返回了空值,页面拿着空用户去渲染。'

function jumps(clock: FakeClock, buffer: PaceBuffer, ms: number): number[] {
  const out: number[] = []
  let before = buffer.getSnapshot().length
  for (let at = 0; at < ms; at += 16) {
    clock.advance(16)
    const now = buffer.getSnapshot().length
    if (now !== before) out.push(now - before)
    before = now
  }
  return out
}

describe('从第一个字就匀速', () => {
  it('fromStart:第一批字到达时也从零开始放,单次不超过一个词', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock, fromStart: true })
    buffer.arrive(ARTICLE)
    expect(buffer.getSnapshot()).toBe('')
    const steps = jumps(clock, buffer, 3000)
    expect(Math.max(...steps)).toBeLessThanOrEqual(8)
    expect(buffer.getSnapshot()).toBe(ARTICLE)
  })
})

describe('收尾', () => {
  it('写完的那一刻剩下的字在三分之一秒内放完,中间不倒出一大块', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock, fromStart: true })
    buffer.arrive(ARTICLE)
    clock.advance(200)
    const left = ARTICLE.length - buffer.getSnapshot().length
    buffer.arrive(ARTICLE, true)
    const steps = jumps(clock, buffer, 336)
    expect(buffer.getSnapshot()).toBe(ARTICLE)
    expect(Math.max(...steps)).toBeLessThan(left / 2)
  })

  it('最后一个词等它写完;停顿 150 毫秒没有新字就不再等', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock, fromStart: true })
    buffer.arrive('hi wor')
    clock.advance(140)
    expect(buffer.getSnapshot()).not.toContain('wor')
    clock.advance(1000)
    expect(buffer.getSnapshot()).toBe('hi wor')
    expect(buffer.caughtUp()).toBe(true)
  })
})

describe('半个标记不露出来', () => {
  it('行首的列表号、井号与没闭合的反引号先扣住,写完那一刻照原文给', () => {
    const clock = new FakeClock()
    for (const tail of ['`', '```ts', '## ', '1.', '- ', '**']) {
      const buffer = new PaceBuffer({ clock, fromStart: true })
      const body = `上一行\n${tail}`
      buffer.arrive(body)
      for (let at = 0; at < 2000; at += 32) {
        clock.advance(32)
        expect(body.slice(0, 4).startsWith(buffer.getSnapshot()), tail).toBe(true)
      }
      buffer.arrive(body, true)
      clock.advance(400)
      expect(buffer.getSnapshot()).toBe(body)
    }
  })

  it('强调与行内代码露到一半时临时收尾,代码围栏与落单的星号不动', () => {
    expect(holdOpenMarker('1. **请求')).toBe('1. **请求**')
    expect(holdOpenMarker('**请求 ')).toBe('**请求**')
    expect(holdOpenMarker('**请求层**:遇到')).toBe('**请求层**:遇到')
    expect(holdOpenMarker('调 `authFe')).toBe('调 `authFe`')
    expect(holdOpenMarker('**调 `authFe')).toBe('**调 `authFe`**')
    expect(holdOpenMarker('读 `a ** b` 再')).toBe('读 `a ** b` 再')
    expect(holdOpenMarker('3 * 4')).toBe('3 * 4')
    expect(holdOpenMarker('2*3 等于')).toBe('2*3 等于')
    expect(holdOpenMarker('转义 \\*不算')).toBe('转义 \\*不算')
    expect(holdOpenMarker('```ts\nconst a = `x')).toBe('```ts\nconst a = `x')
  })

  it('markdown: false 时一个字符都不扣', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock, fromStart: true, markdown: false })
    buffer.arrive('ls *')
    clock.advance(1000)
    expect(buffer.getSnapshot()).toBe('ls *')
  })
})

describe('wordCut', () => {
  it('只停在词尾;超长的一串(网址)可以从中间露', () => {
    expect(wordCut('hello world again', 0, 8, false)).toBe(6)
    expect(wordCut('hello world', 6, 11, false)).toBe(6)
    expect(wordCut('hello world', 6, 11, true)).toBe(11)
    expect(wordCut('x'.repeat(80), 0, 30, false)).toBe(30)
  })
})

describe('出字跟得上模型', () => {
  it('每 50 毫秒到一批、每秒 1500 字:落后不超过五分之一秒', () => {
    const clock = new FakeClock()
    const buffer = new PaceBuffer({ clock })
    clock.advance(1000)
    buffer.arrive('')
    let source = ''
    for (let i = 0; i < 60; i += 1) {
      source += '字'.repeat(75)
      buffer.arrive(source)
      clock.advance(50)
    }
    expect(source.length - buffer.getSnapshot().length).toBeLessThan(300)
  })
})
