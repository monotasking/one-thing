import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../data/computer-source', () => ({ computerHolderSource: () => ({}) }))
vi.mock('../../../data/next/computer-mini-next', async (load) => {
  const real = await load<typeof import('../../../data/next/computer-mini-next')>()
  class FakeSource {
    state = real.EMPTY_MINI_STATE
    subscribe = () => () => undefined
    start = vi.fn()
    close = vi.fn()
    answer = vi.fn()
    stop = vi.fn()
  }
  return { ...real, MiniSource: FakeSource, defaultMiniDeps: () => ({}) }
})

const { ComputerLivePanel, clampPanelSpot } = await import('../ComputerLivePanel')
const { computerPanel } = await import('../../../data/computer-panel')

afterEach(() => {
  cleanup()
  act(() => {
    computerPanel.holding(null, true)
    computerPanel.collapse()
  })
})

describe('会话里的操控画面', () => {
  it('只画在占着电脑的那个会话里;收起之后不画', () => {
    act(() => computerPanel.holding('s1', true))
    render(<><ComputerLivePanel sessionId="s1" /><ComputerLivePanel sessionId="s2" /></>)
    expect(screen.getAllByTestId('computer-live-panel')).toHaveLength(1)
    expect(screen.getByTestId('computer-mini')).toBeTruthy()
    act(() => computerPanel.collapse())
    expect(screen.queryByTestId('computer-live-panel')).toBeNull()
  })

  it('拖到哪儿都夹在会话区里', () => {
    const area = { width: 800, height: 600 }
    const panel = { width: 360, height: 240 }
    expect(clampPanelSpot({ right: -40, top: -5 }, area, panel)).toEqual({ right: 0, top: 0 })
    expect(clampPanelSpot({ right: 900, top: 900 }, area, panel)).toEqual({ right: 440, top: 360 })
    expect(clampPanelSpot({ right: 12.4, top: 30.6 }, area, panel)).toEqual({ right: 12, top: 31 })
    expect(clampPanelSpot({ right: 50, top: 50 }, { width: 200, height: 100 }, panel)).toEqual({ right: 0, top: 0 })
  })
})
