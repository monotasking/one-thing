import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { FloatLayer } from '../FloatWindow'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { EXIT_MS } from '../motion'

describe('FloatLayer 出场:同一实例连续在场,不闪', () => {
  beforeEach(() => {
    useStageStore.setState({ ...initialStageState, locale: 'zh' })
  })

  const win = (host: HTMLElement) => host.querySelector('section')

  it('关闭那一刻同一个 DOM 节点仍在场(带 leaving 动画),EXIT_MS 后才卸载', () => {
    vi.useFakeTimers()
    try {
      const { container } = render(<FloatLayer />)
      act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
      const node = win(container)
      expect(node).toBeTruthy()

      act(() => useStageStore.getState().closeToDock('files'))
      expect(win(container)).toBe(node)
      expect(node!.isConnected).toBe(true)
      expect(node!.className).toContain('leaving')

      act(() => void vi.advanceTimersByTime(EXIT_MS + 10))
      expect(win(container)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('离场途中又被打开:还是同一个节点,leaving 摘掉,不重挂', () => {
    vi.useFakeTimers()
    try {
      const { container } = render(<FloatLayer />)
      act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
      const node = win(container)

      act(() => useStageStore.getState().closeToDock('files'))
      act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
      expect(win(container)).toBe(node)
      expect(node!.className).not.toContain('leaving')

      act(() => void vi.advanceTimersByTime(EXIT_MS + 10))
      expect(win(container)).toBe(node)
      expect(node!.isConnected).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('两扇窗关一扇:另一扇不掉、不换节点', () => {
    vi.useFakeTimers()
    try {
      const { container } = render(<FloatLayer />)
      act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
      act(() => useStageStore.getState().openAs('diff', { kind: 'float' }))
      const both = container.querySelectorAll('section')
      expect(both.length).toBe(2)

      act(() => useStageStore.getState().closeToDock('files'))
      act(() => void vi.advanceTimersByTime(EXIT_MS + 10))
      const rest = container.querySelectorAll('section')
      expect(rest.length).toBe(1)
      expect(rest[0]).toBe(both[1])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('动效档「无」:关浮窗立即卸载,不留 120ms 的空壳', () => {
  beforeEach(() => {
    useStageStore.setState({ ...initialStageState, locale: 'zh' })
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-motion-tier')
  })

  it('关掉的那一次提交里,节点就已经不在了(没有假时钟,没有等待)', () => {
    document.documentElement.setAttribute('data-motion-tier', 'none')
    const { container } = render(<FloatLayer />)
    act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
    expect(container.querySelector('section')).toBeTruthy()

    act(() => useStageStore.getState().closeToDock('files'))
    expect(container.querySelector('section')).toBeNull()
  })

  it('standard 档下照旧留着播出场 —— 这条是上面那条的对照组', () => {
    document.documentElement.setAttribute('data-motion-tier', 'standard')
    const { container } = render(<FloatLayer />)
    act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
    act(() => useStageStore.getState().closeToDock('files'))
    expect(container.querySelector('section')).toBeTruthy()
    expect(container.querySelector('section')!.className).toContain('leaving')
  })
})
