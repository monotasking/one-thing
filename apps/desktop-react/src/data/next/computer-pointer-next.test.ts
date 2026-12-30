import type { ComputerScreenPointer } from '@shared/contracts/client-action'
import { describe, expect, it } from 'vitest'
import { step } from '../../computer-mini/__tests__/activity-fixture'
import { fakeFeed } from './__fixtures__/settings-fakes'
import { pointCovered, ScreenPointerFeed, screenPointerOf } from './computer-pointer-next'

const geometry = { origin: { x: 100, y: 200 }, pointsPerPixel: 0.5 }

describe('真屏幕上那只鼠标画在哪', () => {
  it('作用点按那一帧的几何换成屏幕点;点击画波纹,右键换色,双击两圈;等你确认时不画波纹', () => {
    expect(screenPointerOf(step({ geometry }), null)).toEqual({ x: 120, y: 215, mark: 'click', text: null, to: null, direction: null, asking: false })
    expect(screenPointerOf(step({ geometry, button: 'right' }), null)?.mark).toBe('secondary')
    expect(screenPointerOf(step({ geometry, count: 2 }), null)?.mark).toBe('double')
    expect(screenPointerOf(step({ geometry, phase: 'asking' }), null)).toMatchObject({ mark: 'none', asking: true })
  })

  it('输入、按键留在上一个位置冒气泡;拖拽给终点;没有几何也没有上一个位置就不画', () => {
    const last = { app: 'calc', point: { x: 5, y: 6 } }
    expect(screenPointerOf(step({ geometry, point: null, action: 'type', typed: '你好' }), last)).toMatchObject({ x: 5, y: 6, mark: 'bubble', text: '你好' })
    expect(screenPointerOf(step({ geometry, point: null, action: 'key', keys: 'cmd+s' }), last)).toMatchObject({ mark: 'bubble', text: '⌘S' })
    expect(screenPointerOf(step({ geometry, action: 'drag', to: { x: 80, y: 60 } }), null)).toMatchObject({ mark: 'drag', to: { x: 140, y: 230 } })
    expect(screenPointerOf(step({ geometry: null }), null)).toBeNull()
    expect(screenPointerOf(step({ geometry, point: null, action: 'type', typed: 'x' }), { app: 'Notes', point: { x: 1, y: 1 } })).toBeNull()
  })

  it('跟着信号一步一步交给主进程;晚到的旧信号丢掉;关掉时说一声收起', () => {
    const feed = fakeFeed()
    const sent: Array<ComputerScreenPointer | null> = []
    const pointer = new ScreenPointerFeed({ stream: () => feed.feed, send: (one) => sent.push(one) })
    pointer.start()
    feed.signal('computer.activity', step({ seq: 2, geometry }))
    feed.signal('computer.activity', step({ seq: 1, geometry, point: { x: 0, y: 0 } }))
    feed.signal('computer.activity', step({ seq: 3, geometry, point: null, action: 'type', typed: 'hi' }))
    expect(sent).toEqual([expect.objectContaining({ x: 120, y: 215 }), expect.objectContaining({ x: 120, y: 215, text: 'hi' })])
    pointer.close()
    expect(sent.at(-1)).toBeNull()
  })

  it('被操控的窗口在别的窗口后面、作用点被挡着时收起,不画到挡着它的 app 上;露出来再画', () => {
    const covers = [{ x: 110, y: 205, width: 50, height: 50 }]
    expect(pointCovered({ covers }, { x: 120, y: 215 })).toBe(true)
    expect(pointCovered({ covers }, { x: 300, y: 215 })).toBe(false)
    expect(pointCovered({ covers: [] }, { x: 120, y: 215 })).toBe(false)
    const feed = fakeFeed()
    const sent: Array<ComputerScreenPointer | null> = []
    const pointer = new ScreenPointerFeed({ stream: () => feed.feed, send: (one) => sent.push(one) })
    pointer.start()
    feed.signal('computer.activity', step({ seq: 1, geometry, covers }))
    feed.signal('computer.activity', step({ seq: 2, geometry }))
    expect(sent).toEqual([null, expect.objectContaining({ x: 120, y: 215 })])
  })
})
