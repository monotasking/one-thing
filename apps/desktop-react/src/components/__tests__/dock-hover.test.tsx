import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, within } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { TOOLTIP_DELAY_MS } from '../motion'

beforeEach(() => {
  vi.useFakeTimers()
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
})

afterEach(() => {
  vi.useRealTimers()
})

const LONG_HOVER_MS = 2000

function tileOf(name: string): HTMLElement {
  const strip = document.querySelector('[data-dock="strip"]') as HTMLElement
  return within(strip).getByLabelText(name)
}

function hover(name: string, ms: number) {
  fireEvent.mouseEnter(tileOf(name).parentElement as HTMLElement)
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('Dock 悬停', () => {
  it('① 怎么悬停都不再长出预览泡', () => {
    render(<AppShell />)
    hover('目录', LONG_HOVER_MS)
    expect(document.querySelector('[data-preview]')).toBeNull()
  })

  it('② 名字标签仍然照出(300ms 那一级留着)', () => {
    render(<AppShell />)
    const strip = document.querySelector('[data-dock="strip"]') as HTMLElement
    hover('目录', TOOLTIP_DELAY_MS)
    const labels = Array.from(strip.querySelectorAll('span')).filter((el) => el.textContent === '目录')
    expect(labels).toHaveLength(1)
  })

  it('②b 移开即散', () => {
    render(<AppShell />)
    const strip = document.querySelector('[data-dock="strip"]') as HTMLElement
    hover('目录', TOOLTIP_DELAY_MS)
    fireEvent.mouseLeave(tileOf('目录').parentElement as HTMLElement)
    expect(Array.from(strip.querySelectorAll('span')).filter((el) => el.textContent === '目录')).toHaveLength(0)
  })

  function exposeRoot(): HTMLElement | null {
    return document.querySelector('[data-focus-scope="expose"]')
  }

  function pressArrowDown(): boolean {
    const root = exposeRoot()
    if (!root) return false
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    act(() => {
      root.dispatchEvent(event)
    })
    return event.defaultPrevented
  }

  it('③ 悬停会话总览不会把键盘拽走(泡的第二份监听随泡一起退役)', () => {
    render(<AppShell />)
    act(() => useStageStore.getState().openAs('sessions', { kind: 'stage' }))
    expect(pressArrowDown()).toBe(true)

    act(() => useStageStore.getState().closeToDock('sessions'))
    hover('会话总览', LONG_HOVER_MS)
    expect(document.querySelector('[data-preview]')).toBeNull()
    expect(exposeRoot()).toBeNull()
    expect(pressArrowDown()).toBe(false)
  })
})

describe('Dock 是一块导航地标', () => {
  it('条身落在带名字的 <nav> 里', () => {
    render(<AppShell />)
    const strip = document.querySelector('[data-dock="strip"]') as HTMLElement
    const landmark = strip.closest('nav')
    expect(landmark).toBeTruthy()
    expect(landmark?.getAttribute('aria-label')).toBe('应用坞')
  })
})
