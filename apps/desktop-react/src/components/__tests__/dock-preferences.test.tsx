import { beforeEach, describe, expect, it } from 'vitest'
import { act, render } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { useStageStore } from '../../stage/store'
import { initialStageSettings, initialStageState } from '../../stage/transitions'

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, ...initialStageSettings, locale: 'zh' })
})

const strip = () => document.querySelector('[data-dock="strip"]') as HTMLElement
const runningDots = () => document.querySelectorAll('[data-dock="strip"] [class*="dot"]').length

describe('Dock 偏好:出厂就是升级前的样子', () => {
  it('三格缺省 = 放大开 / 中档 / 运行点开', () => {
    expect(initialStageSettings.dockMagnify).toBe(true)
    expect(initialStageSettings.dockMagnifyLevel).toBe('md')
    expect(initialStageSettings.dockRunningDot).toBe(true)
  })
})

describe('Dock 偏好:放大幅度三档', () => {
  it('换档 = 条上换一个类,三档各不相同', () => {
    render(<AppShell />)
    const seen = new Set<string>()
    for (const level of ['sm', 'md', 'lg'] as const) {
      act(() => useStageStore.getState().setDockMagnifyLevel(level))
      const magnify = [...strip().classList].filter((c) => c.includes('magnify'))
      expect(magnify).toHaveLength(1)
      seen.add(magnify[0])
    }
    expect(seen.size).toBe(3)
  })

  it('关掉放大不换那个类 —— 幅度是幅度,开关是开关,两件事', () => {
    render(<AppShell />)
    const before = [...strip().classList].filter((c) => c.includes('magnify'))
    act(() => useStageStore.getState().setDockMagnify(false))
    expect([...strip().classList].filter((c) => c.includes('magnify'))).toEqual(before)
  })
})

describe('Dock 偏好:运行中指示点', () => {
  it('开着的面上画点,关掉那格之后一颗都不画', () => {
    render(<AppShell />)
    act(() => useStageStore.getState().clickDockIcon('files'))
    const withDots = runningDots()
    expect(withDots).toBeGreaterThan(0)
    act(() => useStageStore.getState().setDockRunningDot(false))
    expect(runningDots()).toBe(0)
    expect(useStageStore.getState().placements.files).toBeTruthy()
    act(() => useStageStore.getState().setDockRunningDot(true))
    expect(runningDots()).toBe(withDots)
  })
})
