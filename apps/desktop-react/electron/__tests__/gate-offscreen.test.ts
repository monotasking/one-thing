import { describe, expect, it } from 'vitest'
import {
  gateSliverPositions,
  landedOnlyOn,
  pickGateDisplay,
  placeGateWindowOffscreen,
  type GateDisplay,
  type GateOffscreenWindow,
  type GateRect,
} from '../gate-offscreen.js'

// 10-24 那台机器的两块屏:主屏是内建的 120Hz,上面接着一块 30Hz 的外接屏(左边沿探出主屏 217px)。
const builtIn: GateDisplay = {
  id: 1,
  label: 'Built-in Retina Display',
  bounds: { x: 0, y: 0, width: 1496, height: 967 },
  workArea: { x: 0, y: 28, width: 1496, height: 939 },
  displayFrequency: 120,
}
const slowExternal: GateDisplay = {
  id: 2,
  label: 'Mi monitor',
  bounds: { x: -217, y: -950, width: 2270, height: 950 },
  workArea: { x: -217, y: -920, width: 2270, height: 920 },
  displayFrequency: 30,
}
const size = { width: 1280, height: 860 }

/** 照实测的 macOS 行为:显示时整扇在屏外就整扇挪进最近那块屏;显示之后只把竖直方向钳到留 32px。 */
function fakeMacWindow(displays: GateDisplay[]): GateOffscreenWindow & { log: string[]; opacity: number; bounds: GateRect } {
  const win = {
    log: [] as string[],
    opacity: 1,
    shown: false,
    bounds: { x: 100, y: 100, ...size },
    getBounds: () => ({ ...win.bounds }),
    setOpacity(value: number) {
      win.opacity = value
      win.log.push(`opacity ${value}`)
    },
    setPosition(x: number, y: number) {
      win.bounds = { ...win.bounds, x, y }
      if (win.shown) {
        const screen = displays.find(d => d.bounds.y <= y && y < d.bounds.y + d.bounds.height) ?? displays[0]
        win.bounds.y = Math.min(win.bounds.y, screen.bounds.y + screen.bounds.height - 32)
      }
      win.log.push(`move ${win.bounds.x},${win.bounds.y}`)
    },
    showInactive() {
      win.shown = true
      win.log.push(`show (opacity ${win.opacity})`)
    },
  }
  return win
}

describe('gate offscreen placement', () => {
  it('picks the primary display when it is fast enough, else the fastest ≥ 60Hz one, else none', () => {
    expect(pickGateDisplay([slowExternal, builtIn], 1)?.id).toBe(1)
    const fastExternal = { ...slowExternal, displayFrequency: 144 }
    expect(pickGateDisplay([{ ...builtIn, displayFrequency: 30 }, fastExternal], 1)?.id).toBe(2)
    expect(pickGateDisplay([slowExternal], 2)).toBeNull()
  })

  it('hangs the window off the work-area corners, leaving 1px inside, and skips corners that reach another display', () => {
    const corners = gateSliverPositions(builtIn, [builtIn, slowExternal], size)
    // 上面两个角的窗身会碰到上方那块外接屏(macOS 还可能往回钳),不要。
    expect(corners).toEqual([
      { x: 1495, y: 966 },
      { x: -1279, y: 966 },
    ])
    expect(gateSliverPositions(builtIn, [builtIn], size)).toHaveLength(4)
  })

  it('counts a landing only when the window touches the target display and nothing else', () => {
    expect(landedOnlyOn({ x: 1495, y: 935, ...size }, builtIn, [builtIn, slowExternal])).toBe(true)
    expect(landedOnlyOn({ x: 773, y: -860, ...size }, builtIn, [builtIn, slowExternal])).toBe(false)
    expect(landedOnlyOn({ x: 1600, y: 935, ...size }, builtIn, [builtIn, slowExternal])).toBe(false)
  })

  it('shows the window transparent, moves it to the sliver after macOS pulled it in, then restores opacity', () => {
    const win = fakeMacWindow([builtIn, slowExternal])
    const placed = placeGateWindowOffscreen(win, [builtIn, slowExternal], 1)
    expect(placed).toEqual({ kind: 'sliver', display: builtIn, bounds: { x: 1495, y: 935, ...size } })
    expect(win.log).toEqual(['opacity 0', 'move 1495,966', 'show (opacity 0)', 'move 1495,935', 'opacity 1'])
  })

  it('falls back to the old placement when no display reaches 60Hz', () => {
    const win = fakeMacWindow([slowExternal])
    const placed = placeGateWindowOffscreen(win, [slowExternal], 2)
    expect(placed.kind).toBe('legacy')
    expect(placed.kind === 'legacy' && placed.reason).toBe('no-fast-display')
    expect(win.log).toEqual(['move 20000,0', 'show (opacity 1)'])
  })
})
