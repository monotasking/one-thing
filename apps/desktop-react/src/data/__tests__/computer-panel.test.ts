import { describe, expect, it } from 'vitest'
import { COMPUTER_PANEL_LINGER_MS, ComputerPanel, type ComputerPanelPorts } from '../computer-panel'

/**
 * 会话里的操控画面:什么时候开、什么时候收(搬自从前主进程的置顶小窗口)。有人占着就在那个会话里开(设置开着、这一段没点过收起);
 * 没人占着停 3 秒再收;点过收起这一段不再自动开;开关开着就收、收着就开。
 */
function rig() {
  const timers: Array<{ run: () => void; ms: number; live: boolean }> = []
  const ports: ComputerPanelPorts = {
    setTimeout: (run, ms) => {
      const timer = { run, ms, live: true }
      timers.push(timer)
      return () => { timer.live = false }
    },
  }
  const panel = new ComputerPanel(ports)
  const fire = () => { for (const timer of timers.splice(0)) if (timer.live) timer.run() }
  return { panel, timers, fire }
}

describe('ComputerPanel', () => {
  it('有人占着就在那个会话里开;没人占着停 3 秒再收,停的那段还画在刚才那个会话里', () => {
    const { panel, timers, fire } = rig()
    let changes = 0
    panel.subscribe(() => { changes += 1 })
    panel.holding('s1', true)
    expect(panel.state).toEqual({ visible: true, sessionId: 's1' })
    panel.holding(null, true)
    expect(timers.map((one) => one.ms)).toEqual([COMPUTER_PANEL_LINGER_MS])
    expect(panel.state).toEqual({ visible: true, sessionId: 's1' })
    fire()
    expect(panel.state.visible).toBe(false)
    panel.holding('s2', true)
    expect(panel.state).toEqual({ visible: true, sessionId: 's2' })
    expect(changes).toBe(3)
  })

  it('停留期间又有人占着:不收', () => {
    const { panel, fire } = rig()
    panel.holding('s1', true)
    panel.holding(null, true)
    panel.holding('s1', true)
    fire()
    expect(panel.state.visible).toBe(true)
  })

  it('点过收起:这一段不再自动开;下一段(没人占着之后)照常开', () => {
    const { panel, fire } = rig()
    panel.holding('s1', true)
    panel.collapse()
    panel.holding('s1', true)
    expect(panel.state.visible).toBe(false)
    panel.holding(null, true)
    fire()
    panel.holding('s1', true)
    expect(panel.state.visible).toBe(true)
  })

  it('设置关了不自动开;开关开着就收、收着就开,并答开了没有;从没人占过时开关什么都不做', () => {
    const { panel } = rig()
    expect(panel.toggle()).toBe(false)
    panel.holding('s1', false)
    expect(panel.state.visible).toBe(false)
    expect(panel.toggle()).toBe(true)
    expect(panel.toggle()).toBe(false)
  })
})
