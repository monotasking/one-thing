import { describe, expect, it } from 'vitest'
import { step } from './activity-fixture'
import { cursorOf, fitFrame, keyLabel, markOf, placePoint, placeRect, reprojector, toneOf, toScreen } from '../mini-geometry'

describe('截图怎么铺进小窗口', () => {
  it('按比例完整放进去、居中;帧上的点跟着同一个比例走', () => {
    const fit = fitFrame({ width: 360, height: 180 }, { width: 400, height: 300 })
    expect(fit).toEqual({ x: 60, y: 0, width: 240, height: 180, scale: 0.6 })
    expect(placePoint(fit, { x: 100, y: 50 })).toEqual({ x: 120, y: 30 })
    expect(placeRect(fit, { x: 0, y: 0, width: 100, height: 100 })).toEqual({ x: 60, y: 0, width: 60, height: 60 })
    expect(fitFrame({ width: 0, height: 100 }, { width: 400, height: 300 }).scale).toBe(0)
  })
})

describe('onething 的鼠标', () => {
  it('有作用点就去那里;输入、按键留在上一个位置;换了 app 不沿用', () => {
    expect(cursorOf(step(), null)).toEqual({ x: 40, y: 30 })
    expect(cursorOf(step({ point: null, action: 'type' }), { app: 'calc', point: { x: 1, y: 2 } })).toEqual({ x: 1, y: 2 })
    expect(cursorOf(step({ point: null, action: 'type' }), { app: 'Notes', point: { x: 1, y: 2 } })).toBeNull()
  })

  it('标记只在动作发出去那一刻(before)画:单击一圈、双击两圈、右键换色、输入气泡、按键气泡、滚动箭头、拖拽轨迹', () => {
    expect(markOf(step())).toEqual({ kind: 'ripple', rings: 1, secondary: false })
    expect(markOf(step({ count: 2 }))).toEqual({ kind: 'ripple', rings: 2, secondary: false })
    expect(markOf(step({ button: 'right' }))).toEqual({ kind: 'ripple', rings: 1, secondary: true })
    expect(markOf(step({ action: 'type', typed: '你好' }))).toEqual({ kind: 'bubble', text: '你好' })
    expect(markOf(step({ action: 'key', keys: 'cmd+shift+s' }))).toEqual({ kind: 'bubble', text: '⌘⇧S' })
    expect(markOf(step({ action: 'scroll', direction: 'down' }))).toEqual({ kind: 'arrow', direction: 'down' })
    expect(markOf(step({ action: 'drag', to: { x: 9, y: 9 } }))).toEqual({ kind: 'trail', to: { x: 9, y: 9 } })
    expect(markOf(step({ phase: 'asking' }))).toBeNull()
    expect(markOf(step({ phase: 'after' }))).toBeNull()
  })

  it('按键写成 macOS 菜单里的样子', () => {
    expect(keyLabel('cmd + enter')).toBe('⌘↩')
    expect(keyLabel('ctrl+alt+delete')).toBe('⌃⌥⌫')
    expect(keyLabel('f5')).toBe('f5')
  })

  it('整扇窗的样子:等你确认是橙框;没做、出错是停下;没人占着是空闲', () => {
    expect(toneOf(step({ phase: 'asking' }), true)).toBe('asking')
    expect(toneOf(step({ phase: 'failed' }), true)).toBe('stopped')
    expect(toneOf(step({ phase: 'after' }), true)).toBe('working')
    expect(toneOf(step({ phase: 'after' }), false)).toBe('idle')
    expect(toneOf(null, false)).toBe('idle')
  })
})

describe('实时画面上画这一步(第四期)', () => {
  const stepGeometry = { origin: { x: 100, y: 200 }, pointsPerPixel: 0.5 }
  it('同一帧原样;别的帧按两帧的几何经屏幕点换算;没几何或别的 app 不画', () => {
    const same = reprojector({ frame: 1, app: 'Calc', geometry: null }, { id: 1, app: 'Calc', geometry: null })
    expect(same?.point({ x: 3, y: 4 })).toEqual({ x: 3, y: 4 })
    // 动作那一帧:像素 (40, 30) = 屏幕点 (120, 215);实时帧窗口挪到 (110, 200)、截得更小(一像素 1 点)。
    const moved = reprojector({ frame: 1, app: 'Calc', geometry: stepGeometry }, { id: 9, app: 'calc', geometry: { origin: { x: 110, y: 200 }, pointsPerPixel: 1 } })
    expect(moved?.point({ x: 40, y: 30 })).toEqual({ x: 10, y: 15 })
    expect(moved?.length(20)).toBe(10)
    expect(reprojector({ frame: 1, app: 'Calc', geometry: null }, { id: 9, app: 'Calc', geometry: stepGeometry })).toBeNull()
    expect(reprojector({ frame: 1, app: 'Calc', geometry: stepGeometry }, { id: 9, app: 'Notes', geometry: stepGeometry })).toBeNull()
  })

  it('帧上的像素换成屏幕点', () => {
    expect(toScreen(stepGeometry, { x: 40, y: 30 })).toEqual({ x: 120, y: 215 })
  })
})
