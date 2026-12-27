import { describe, expect, it } from 'vitest'
import { ComputerMiniWindow, MINI_WINDOW_LINGER_MS, MINI_WINDOW_MIN, MINI_WINDOW_SIZE, parseMiniBounds, placeMiniWindow, type ComputerMiniWindowPorts } from '../computer-mini-window'

/**
 * 电脑操控的置顶小窗口:什么时候开、什么时候收。有人占着就弹(设置开着、这一段没点过收起);没人占着停 3 秒再收;
 * 点过收起这一段不再自动弹;开关开着就收、收着就开;「回到会话」交给主窗口。
 */
function rig() {
  const log: string[] = []
  const timers: Array<{ run: () => void; ms: number; live: boolean }> = []
  let closeWindow: (() => void) | undefined
  let created = 0
  const ports: ComputerMiniWindowPorts = {
    create: (closed) => {
      created += 1
      closeWindow = closed
      return { showInactive: () => log.push('show'), hide: () => log.push('hide'), isDestroyed: () => false }
    },
    openSession: (id) => log.push(`open:${id}`),
    setTimeout: (run, ms) => {
      const timer = { run, ms, live: true }
      timers.push(timer)
      return () => { timer.live = false }
    },
  }
  const mini = new ComputerMiniWindow(ports)
  const fire = () => { for (const timer of timers.splice(0)) if (timer.live) timer.run() }
  return { mini, log, timers, fire, created: () => created, close: () => closeWindow?.() }
}

describe('ComputerMiniWindow', () => {
  it('有人占着就弹(不抢焦点);没人占着停 3 秒再收;窗口只造一次', () => {
    const { mini, log, timers, fire, created } = rig()
    mini.run({ op: 'holding', sessionId: 's1', autoOpen: true })
    expect(log).toEqual(['show'])
    expect(mini.visible).toBe(true)
    mini.run({ op: 'holding', sessionId: null, autoOpen: true })
    expect(timers.map((one) => one.ms)).toEqual([MINI_WINDOW_LINGER_MS])
    expect(log).toEqual(['show'])
    fire()
    expect(log).toEqual(['show', 'hide'])
    mini.run({ op: 'holding', sessionId: 's2', autoOpen: true })
    expect(created()).toBe(1)
  })

  it('停留期间又有人占着:不收', () => {
    const { mini, log, fire } = rig()
    mini.run({ op: 'holding', sessionId: 's1', autoOpen: true })
    mini.run({ op: 'holding', sessionId: null, autoOpen: true })
    mini.run({ op: 'holding', sessionId: 's1', autoOpen: true })
    fire()
    expect(log).toEqual(['show', 'show'])
    expect(mini.visible).toBe(true)
  })

  it('点过收起:这一段不再自动弹;下一段(没人占着之后)照常弹', () => {
    const { mini, log, fire } = rig()
    mini.run({ op: 'holding', sessionId: 's1', autoOpen: true })
    mini.run({ op: 'collapse' })
    mini.run({ op: 'holding', sessionId: 's1', autoOpen: true })
    expect(log).toEqual(['show', 'hide'])
    mini.run({ op: 'holding', sessionId: null, autoOpen: true })
    fire()
    mini.run({ op: 'holding', sessionId: 's1', autoOpen: true })
    expect(log.at(-1)).toBe('show')
  })

  it('设置关了不自动弹;开关开着就收、收着就开;回到会话交给主窗口', () => {
    const { mini, log } = rig()
    mini.run({ op: 'holding', sessionId: 's1', autoOpen: false })
    expect(log).toEqual([])
    mini.run({ op: 'toggle' })
    mini.run({ op: 'toggle' })
    mini.run({ op: 'openSession', sessionId: 's1' })
    expect(log).toEqual(['show', 'hide', 'open:s1'])
  })

  it('窗口被关掉之后再弹就重新造一扇', () => {
    const { mini, created, close } = rig()
    mini.run({ op: 'toggle' })
    close()
    expect(mini.visible).toBe(false)
    mini.run({ op: 'toggle' })
    expect(created()).toBe(2)
  })
})

describe('placeMiniWindow', () => {
  const screen = { x: 0, y: 25, width: 1440, height: 875 }
  it('第一次放在主屏工作区右下角', () => {
    expect(placeMiniWindow(null, [screen])).toEqual({ x: 1440 - MINI_WINDOW_SIZE.width - 16, y: 900 - MINI_WINDOW_SIZE.height - 16, ...MINI_WINDOW_SIZE })
  })
  it('记过的位置在屏上就用它,超出边就夹回来,太小按最小;整个在屏外(换了显示器)回到右下角', () => {
    expect(placeMiniWindow({ x: 100, y: 100, width: 400, height: 300 }, [screen])).toEqual({ x: 100, y: 100, width: 400, height: 300 })
    expect(placeMiniWindow({ x: 1300, y: 800, width: 400, height: 300 }, [screen])).toEqual({ x: 1040, y: 600, width: 400, height: 300 })
    expect(placeMiniWindow({ x: 10, y: 30, width: 50, height: 50 }, [screen])).toMatchObject({ width: MINI_WINDOW_MIN.width, height: MINI_WINDOW_MIN.height })
    expect(placeMiniWindow({ x: 5000, y: 5000, width: 360, height: 240 }, [screen])).toEqual(placeMiniWindow(null, [screen]))
  })
  it('位置文件只认四个有限数', () => {
    expect(parseMiniBounds({ x: 1, y: 2, width: 3, height: 4 })).toEqual({ x: 1, y: 2, width: 3, height: 4 })
    expect(parseMiniBounds({ x: 1, y: 2, width: '3', height: 4 })).toBeNull()
    expect(parseMiniBounds(null)).toBeNull()
  })
})
