import { describe, expect, it } from 'vitest'
import type { ComputerScreenPointer } from '@shared/contracts/client-action'
import { ComputerScreenPointerHost, SCREEN_POINTER_HIDE_DELAY_MS, SCREEN_POINTER_PAGE, type ScreenPointerDrawing, type ScreenRect } from '../computer-screen-pointer.js'

const LEFT: ScreenRect = { x: 0, y: 0, width: 1440, height: 900 }
const RIGHT: ScreenRect = { x: 1440, y: 0, width: 1920, height: 1080 }

function rig() {
  const calls: string[] = []
  const drawings: Array<ScreenPointerDrawing | null> = []
  const timers: Array<() => void> = []
  const host = new ComputerScreenPointerHost({
    displayAt: (point) => (point.x >= 1440 ? RIGHT : LEFT),
    setTimeout: (run) => { timers.push(run); return () => { timers.splice(timers.indexOf(run), 1) } },
    createOverlay: (bounds) => {
      calls.push(`create:${bounds.x}`)
      return {
        setBounds: (next) => calls.push(`bounds:${next.x}`),
        showInactive: () => calls.push('show'),
        hide: () => calls.push('hide'),
        draw: (drawing) => drawings.push(drawing),
        destroy: () => calls.push('destroy'),
      }
    },
  })
  return { host, calls, drawings, timers }
}

const at = (x: number, y: number, extra: Partial<ComputerScreenPointer> = {}): ComputerScreenPointer => ({ x, y, mark: 'click', text: null, to: null, direction: null, asking: false, ...extra })

describe('真屏幕上 onething 的鼠标', () => {
  it('第一步造窗铺满那块屏、不抢焦点地显示;坐标减掉那块屏的左上角;换到另一块屏就挪窗', () => {
    const { host, calls, drawings } = rig()
    host.update(at(100, 200))
    expect(calls).toEqual(['create:0', 'show'])
    expect(drawings.at(-1)).toMatchObject({ x: 100, y: 200, mark: 'click', seq: 1 })
    host.update(at(1500, 300, { mark: 'drag', to: { x: 1600, y: 350 } }))
    expect(calls).toEqual(['create:0', 'show', 'bounds:1440'])
    expect(drawings.at(-1)).toMatchObject({ x: 60, y: 300, to: { x: 160, y: 350 }, seq: 2 })
  })

  it('收起:先淡出,稍后才藏窗口;藏之前又来一步就接着画、不藏', () => {
    const { host, calls, drawings, timers } = rig()
    host.update(at(10, 10))
    host.update(null)
    expect(drawings.at(-1)).toBeNull()
    expect(timers).toHaveLength(1)
    host.update(at(20, 20))
    expect(timers).toHaveLength(0)
    host.update(null)
    timers[0]?.()
    expect(calls.at(-1)).toBe('hide')
    expect(host.visible).toBe(false)
    host.update(at(30, 30))
    expect(calls.at(-1)).toBe('show')
    host.dispose()
    expect(calls.at(-1)).toBe('destroy')
    expect(SCREEN_POINTER_HIDE_DELAY_MS).toBeGreaterThan(0)
  })

  it('页面只经 textContent 写字,并锁死不加载任何外部东西', () => {
    expect(SCREEN_POINTER_PAGE).toContain("default-src 'none'")
    expect(SCREEN_POINTER_PAGE).toContain('b.textContent=')
    expect(SCREEN_POINTER_PAGE).not.toContain('innerHTML')
  })
})
