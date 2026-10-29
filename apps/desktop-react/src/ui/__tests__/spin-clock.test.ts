import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startSpinClock } from '../spin-clock'

/**
 * 钉一件事:角度只写在带 `data-spin` 的元素身上,**不写 `<html>`**(2026-10-28)。
 * 写在根上,自定义属性会继承,每帧全文档几千个节点重算样式,渲染进程 CPU 常年 100% 以上。
 */
describe('spin-clock:角度只写转圈的元素', () => {
  let frames: FrameRequestCallback[] = []
  let stop: () => void = () => {}

  beforeEach(() => {
    frames = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  })
  afterEach(() => {
    stop()
    document.body.innerHTML = ''
    document.documentElement.style.removeProperty('--spin-angle')
    vi.unstubAllGlobals()
  })

  it('带 data-spin 的元素拿到同一个角度;<html> 与别的元素不写', () => {
    document.body.innerHTML = '<span id="a" data-spin=""></span><span id="b" data-spin=""></span><span id="plain"></span>'
    stop = startSpinClock()
    const run = (now: number): void => { const cb = frames.shift(); cb?.(now) }
    run(performance.now() + 250)

    const a = document.getElementById('a')!.style.getPropertyValue('--spin-angle')
    const b = document.getElementById('b')!.style.getPropertyValue('--spin-angle')
    expect(a).toMatch(/deg$/)
    expect(b).toBe(a)
    expect(document.getElementById('plain')!.style.getPropertyValue('--spin-angle')).toBe('')
    expect(document.documentElement.style.getPropertyValue('--spin-angle')).toBe('')
  })

  it('后挂上的圈下一帧就拿到角度', () => {
    stop = startSpinClock()
    frames.shift()?.(performance.now())
    document.body.innerHTML = '<span id="late" data-spin=""></span>'
    frames.shift()?.(performance.now() + 100)
    expect(document.getElementById('late')!.style.getPropertyValue('--spin-angle')).toMatch(/deg$/)
  })
})
