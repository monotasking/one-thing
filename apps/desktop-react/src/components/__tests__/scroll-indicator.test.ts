import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCROLLBAR_MIN_PX, startScrollIndicator, thumbAxis } from '../scroll-indicator'
import { SCROLLBAR_IDLE_MS } from '../motion'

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
    vi.unstubAllGlobals()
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

  it('窗口缩放时按容器的新位置重画,不留在原地', () => {
    stop = startScrollIndicator()
    const el = document.createElement('div')
    document.body.append(el)
    const layout = (width: number, height: number): void => {
      vi.stubGlobal('innerWidth', width)
      vi.stubGlobal('innerHeight', height)
      el.getBoundingClientRect = () => new DOMRect(0, 0, width - 200, height)
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: height })
      Object.defineProperty(el, 'scrollHeight', { configurable: true, value: height * 2 })
    }
    const thumb = document.querySelector<HTMLElement>('[data-axis="y"]')

    layout(1200, 800)
    scroll(el)
    vi.advanceTimersByTime(20)
    expect(thumb?.style.right).toBe('200px')
    expect(thumb?.style.height).toBe('400px')

    layout(900, 600)
    window.dispatchEvent(new Event('resize'))
    vi.advanceTimersByTime(20)
    expect(thumb?.style.right).toBe('200px')
    expect(thumb?.style.height).toBe('300px')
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
    expect(thumbAxis(0, 600, 0)).toBeNull()
  })

  it('长度按滚动口 / 内容总长的比例算,起点按滚掉的比例算', () => {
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
