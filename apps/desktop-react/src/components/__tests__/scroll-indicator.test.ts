import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCROLLBAR_MIN_PX, startScrollIndicator, thumbAxis } from '../scroll-indicator'
import { SCROLLBAR_IDLE_MS } from '../motion'

/**
 * 「滚动条平时隐、滚动时显」的那一半(另一半是画在真浏览器里的那条悬浮拇指,
 * jsdom 里量不到)。这里守两件:
 *  ① **谁被挂上标记**:正在滚的那一个容器,以及文档自己滚时的 `body`;
 *  ② **拇指几何**的纯函数(`thumbAxis`):长度、起点、夹紧与「装得下就不画」。
 */
describe('startScrollIndicator', () => {
  let stop: (() => void) | null = null

  const scroll = (target: EventTarget): void => {
    target.dispatchEvent(new Event('scroll'))
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    stop?.()
    stop = null
    document.body.removeAttribute('data-scroll-active')
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('滚动哪个容器就只给哪个容器挂标记,停手后收回', () => {
    stop = startScrollIndicator()
    const a = document.createElement('div')
    const b = document.createElement('div')
    document.body.append(a, b)

    scroll(a)
    expect(a.hasAttribute('data-scroll-active')).toBe(true)
    expect(b.hasAttribute('data-scroll-active')).toBe(false)
    expect(document.body.hasAttribute('data-scroll-active')).toBe(false)

    // 换一个容器滚:上一格的标记当场撤掉,不留下一条同屏亮着的旧竖条。
    scroll(b)
    expect(a.hasAttribute('data-scroll-active')).toBe(false)
    expect(b.hasAttribute('data-scroll-active')).toBe(true)

    vi.advanceTimersByTime(SCROLLBAR_IDLE_MS - 1)
    expect(b.hasAttribute('data-scroll-active')).toBe(true)
    vi.advanceTimersByTime(1)
    expect(b.hasAttribute('data-scroll-active')).toBe(false)
  })

  it('连着滚就一直在,计时从最后一次算', () => {
    stop = startScrollIndicator()
    const el = document.createElement('div')
    document.body.append(el)

    scroll(el)
    vi.advanceTimersByTime(SCROLLBAR_IDLE_MS - 100)
    scroll(el)
    vi.advanceTimersByTime(SCROLLBAR_IDLE_MS - 100)
    expect(el.hasAttribute('data-scroll-active')).toBe(true)
    vi.advanceTimersByTime(100)
    expect(el.hasAttribute('data-scroll-active')).toBe(false)
  })

  it('文档自己滚时标记落在 body 上(视口滚动条认的是 body)', () => {
    stop = startScrollIndicator()
    scroll(document)
    expect(document.body.hasAttribute('data-scroll-active')).toBe(true)
  })

  it('幂等:第二次拿到同一个停止函数,停一次就撤监听', () => {
    const first = startScrollIndicator()
    const second = startScrollIndicator()
    expect(second).toBe(first)
    stop = second

    const el = document.createElement('div')
    document.body.append(el)
    scroll(el)
    expect(el.hasAttribute('data-scroll-active')).toBe(true)

    stop()
    stop = null
    expect(el.hasAttribute('data-scroll-active')).toBe(false)
    scroll(el)
    expect(el.hasAttribute('data-scroll-active')).toBe(false)
  })
})

describe('thumbAxis', () => {
  it('内容装得下就不画', () => {
    expect(thumbAxis(600, 600, 0)).toBeNull()
    expect(thumbAxis(600, 601, 0)).toBeNull()
    // 滚动口还没有尺寸(未排版)时同样不画。
    expect(thumbAxis(0, 600, 0)).toBeNull()
  })

  it('长度按滚动口 / 内容总长的比例算,起点按滚掉的比例算', () => {
    // 滚动口 600、内容 1200:拇指半屏 300,可走 300。
    expect(thumbAxis(600, 1200, 0)).toEqual({ size: 300, start: 0 })
    expect(thumbAxis(600, 1200, 300)).toEqual({ size: 300, start: 150 })
    expect(thumbAxis(600, 1200, 600)).toEqual({ size: 300, start: 300 })
  })

  it('拇指有最短长度,长列表里不会缩成一点', () => {
    expect(thumbAxis(600, 600_000, 0)).toEqual({ size: SCROLLBAR_MIN_PX, start: 0 })
    expect(thumbAxis(600, 600_000, 599_400)).toEqual({
      size: SCROLLBAR_MIN_PX,
      start: 600 - SCROLLBAR_MIN_PX,
    })
  })

  it('滚动位置超出范围时夹回两端', () => {
    expect(thumbAxis(600, 1200, -100)?.start).toBe(0)
    expect(thumbAxis(600, 1200, 99999)?.start).toBe(300)
  })
})
