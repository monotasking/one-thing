import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { DOCK_HIDE_DELAY_MS, DOCK_WAKE_DWELL_MS } from '../motion'
import { DOCK_WAKE_BAND } from '../../stage/transitions'

const dragFlag = vi.hoisted(() => ({ active: false }))
vi.mock('../../ui/drag/DragSession', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../ui/drag/DragSession')>()
  return { ...mod, isDragActive: () => dragFlag.active }
})

beforeEach(() => {
  vi.useFakeTimers()
  dragFlag.active = false
  useStageStore.setState({ ...initialStageState, locale: 'zh', dockDisplay: 'autohide' })
})

afterEach(() => {
  vi.useRealTimers()
})

function dockNav(): HTMLElement {
  const strip = document.querySelector('[data-dock="strip"]') as HTMLElement
  return strip.closest('nav') as HTMLElement
}

const isHidden = () =>
  dockNav()
    .className.split(/\s+/)
    .some((c) => /(^|_)hidden(_|$)/.test(c))

function move(x: number, y: number) {
  act(() => {
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }))
  })
}

function tick(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

const inBand = (): [number, number] => [Math.floor(window.innerWidth / 2), window.innerHeight - 2]

describe('自动隐藏:唤醒是停留不是碰到', () => {
  it('① 平时藏着', () => {
    render(<AppShell />)
    expect(isHidden()).toBe(true)
  })

  it('② 进带 → 停满门槛 → 出来', () => {
    render(<AppShell />)
    move(...inBand())
    expect(isHidden()).toBe(true)
    tick(DOCK_WAKE_DWELL_MS)
    expect(isHidden()).toBe(false)
  })

  it('③ 进带 → 没停够就出带 → 不唤醒(「穿过去」那一下)', () => {
    render(<AppShell />)
    const [x, y] = inBand()
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS - 60)
    move(x, y - 200)
    tick(DOCK_WAKE_DWELL_MS * 3)
    expect(isHidden()).toBe(true)
  })

  it('④ 出带之后重新进带 = 重新计时,不许把上一次的零头算进来', () => {
    render(<AppShell />)
    const [x, y] = inBand()
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS - 20)
    move(x, y - 200)
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS - 20)
    expect(isHidden()).toBe(true)
    tick(20)
    expect(isHidden()).toBe(false)
  })

  it('⑤ 在带内一直动(没出带)照旧算连续停留 —— 续表不是重排', () => {
    render(<AppShell />)
    const [x, y] = inBand()
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS - 40)
    move(x + 40, y - 1)
    tick(40)
    expect(isHidden()).toBe(false)
  })

  it('⑫ 停在带的上缘(不必贴到底)也出来 —— 09-13「必须完全贴到底部」的修法', () => {
    render(<AppShell />)
    const [x] = inBand()
    move(x, window.innerHeight - DOCK_WAKE_BAND)
    tick(DOCK_WAKE_DWELL_MS)
    expect(isHidden()).toBe(false)
  })
})

describe('自动隐藏:拖着东西时不唤醒', () => {
  it('⑬ 拖拽中停在带内停够 → 不出来;松手之后再进带 → 照旧出来', () => {
    render(<AppShell />)
    const [x, y] = inBand()
    dragFlag.active = true
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS * 3)
    expect(isHidden()).toBe(true)
    dragFlag.active = false
    tick(DOCK_WAKE_DWELL_MS * 3)
    expect(isHidden()).toBe(true)
    move(x + 1, y)
    tick(DOCK_WAKE_DWELL_MS)
    expect(isHidden()).toBe(false)
  })

  it('⑭ 停留期间起了拖:到点那一刻再问一次,不出来', () => {
    render(<AppShell />)
    const [x, y] = inBand()
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS - 60)
    dragFlag.active = true
    tick(60)
    expect(isHidden()).toBe(true)
  })

  it('⑯ 拖拽期间不起表:松手后的停留从松手后的第一发 move 起算,不借拖拽期间的零头', () => {
    render(<AppShell />)
    const [x, y] = inBand()
    dragFlag.active = true
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS - 10)
    dragFlag.active = false
    move(x + 1, y)
    tick(10)
    expect(isHidden()).toBe(true)
    tick(DOCK_WAKE_DWELL_MS - 10)
    expect(isHidden()).toBe(false)
  })

  it('⑮ 已经出来的 Dock,拖拽起了之后走既有留驻 / 收回,不是当场收', () => {
    render(<AppShell />)
    const [x, y] = inBand()
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS)
    expect(isHidden()).toBe(false)
    dragFlag.active = true
    move(x, y - 1)
    tick(DOCK_HIDE_DELAY_MS * 2)
    expect(isHidden()).toBe(false)
  })
})

describe('自动隐藏:出窗即取消(去点系统 Dock,我们的不许跟着弹)', () => {
  it('⑥ 进带 → window blur → 到点不唤醒', () => {
    render(<AppShell />)
    move(...inBand())
    tick(DOCK_WAKE_DWELL_MS - 100)
    act(() => {
      fireEvent.blur(window)
    })
    tick(DOCK_WAKE_DWELL_MS * 3)
    expect(isHidden()).toBe(true)
  })

  it('⑦ 进带 → 指针移出文档(pointerleave)→ 不唤醒', () => {
    render(<AppShell />)
    move(...inBand())
    tick(DOCK_WAKE_DWELL_MS - 100)
    act(() => {
      fireEvent.pointerLeave(document)
    })
    tick(DOCK_WAKE_DWELL_MS * 3)
    expect(isHidden()).toBe(true)
  })

  it('⑧ 进带 → mouseout 且 relatedTarget 为 null → 不唤醒', () => {
    render(<AppShell />)
    move(...inBand())
    tick(DOCK_WAKE_DWELL_MS - 100)
    act(() => {
      fireEvent.mouseOut(document, { relatedTarget: null })
    })
    tick(DOCK_WAKE_DWELL_MS * 3)
    expect(isHidden()).toBe(true)
  })

  it('⑨ 进带 → 页面转入后台 → 不唤醒', () => {
    render(<AppShell />)
    move(...inBand())
    tick(DOCK_WAKE_DWELL_MS - 100)
    act(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      fireEvent(document, new Event('visibilitychange'))
    })
    tick(DOCK_WAKE_DWELL_MS * 3)
    expect(isHidden()).toBe(true)
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })

  it('⑩ 坐标越出视口(拖到系统 Dock 上)也算出窗', () => {
    render(<AppShell />)
    const [x, y] = inBand()
    move(x, y)
    tick(DOCK_WAKE_DWELL_MS - 100)
    move(x, window.innerHeight + 30)
    tick(DOCK_WAKE_DWELL_MS * 3)
    expect(isHidden()).toBe(true)
  })

  it('⑪ 已经出来之后出窗:走既有的 300ms 收回宽限,不是当场收', () => {
    render(<AppShell />)
    move(...inBand())
    tick(DOCK_WAKE_DWELL_MS)
    expect(isHidden()).toBe(false)
    act(() => {
      fireEvent.blur(window)
    })
    tick(DOCK_HIDE_DELAY_MS - 50)
    expect(isHidden()).toBe(false)
    tick(50)
    expect(isHidden()).toBe(true)
  })
})
