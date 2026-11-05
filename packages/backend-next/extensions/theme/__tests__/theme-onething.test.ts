import { describe, expect, it } from 'vitest'
import { THEME_MODES, type ThemeMode } from '@onething/contract/theme'
import { DEFAULT_THEME_ID, findBuiltinTheme, themeVariables } from '../theme-catalog.js'

type Rgb = readonly [number, number, number]

function rgbOf(color: string): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim())
  if (!hex) throw new Error(`不是六位色值:${color}`)
  const value = parseInt(hex[1]!, 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function luminance([r, g, b]: Rgb): number {
  const linear = (channel: number) => {
    const v = channel / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

function over(ink: Rgb, alpha: number, base: Rgb): Rgb {
  return [0, 1, 2].map((i) => Math.round(ink[i]! * alpha + base[i]! * (1 - alpha))) as unknown as Rgb
}

function rolesOf(mode: ThemeMode) {
  const variables = themeVariables(findBuiltinTheme(DEFAULT_THEME_ID)!, mode)
  const role = (name: string) => rgbOf(variables[`--role-${name}`] ?? '')
  return {
    variables,
    shelf: rgbOf(variables['--role-shelf'] ?? variables['--role-card'] ?? ''),
    canvas: role('canvas'),
    card: role('card'),
    raised: role('raised'),
    thumb: role('thumb'),
    inset: role('inset'),
    line: role('line'),
    ink: role('ink'),
    ink2: role('ink-2'),
    ink3: role('ink-3'),
    weak: role('ink-weak'),
    warn: role('warn'),
    info: role('info'),
    tooltipBg: role('tooltip-bg'),
    tooltipFg: role('tooltip-fg'),
  }
}

describe('Onething 的架子', () => {
  it('浅色档跟卡片同色,不比画布暗', () => {
    const t = rolesOf('light')
    expect(t.variables['--role-shelf']).toBeUndefined()
    expect(luminance(t.shelf)).toBeGreaterThanOrEqual(luminance(t.canvas))
  })

  it('深色档比画布再退一档', () => {
    const t = rolesOf('dark')
    expect(luminance(t.shelf)).toBeLessThan(luminance(t.canvas))
  })
})

describe.each(THEME_MODES)('Onething 的 %s 档', (mode) => {
  const t = rolesOf(mode)
  const surfaces = [t.shelf, t.inset, t.canvas, t.card, t.raised]

  it('越浮越亮:画布 < 卡片 ≤ 浮层', () => {
    expect(luminance(t.canvas)).toBeLessThan(luminance(t.card))
    expect(luminance(t.card)).toBeLessThanOrEqual(luminance(t.raised))
  })

  it('分段切换的选中项比槽亮,看得出来', () => {
    const track = over(t.ink, 0.06, t.canvas)
    expect(luminance(t.thumb)).toBeGreaterThan(luminance(track))
    expect(contrast(t.thumb, track)).toBeGreaterThanOrEqual(1.12)
  })

  it('四档字压在每一层面上都不低于 4.5', () => {
    for (const surface of surfaces) {
      for (const ink of [t.ink, t.ink2, t.ink3, t.weak]) expect(contrast(ink, surface)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('四档字压在悬停底上也不低于 4.5', () => {
    for (const surface of surfaces) {
      for (const ink of [t.ink, t.ink2, t.ink3, t.weak]) expect(contrast(ink, over(t.ink, 0.06, surface))).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('字的四档一档比一档弱', () => {
    const steps = [t.ink, t.ink2, t.ink3, t.weak].map((ink) => contrast(ink, t.canvas))
    expect(steps).toEqual([...steps].sort((a, b) => b - a))
    expect(new Set(steps).size).toBe(4)
  })

  it('强调色当字、当底都不低于 4.5', () => {
    const accent = rgbOf(t.variables['--ui-action-primary-bg'] ?? '')
    const onAccent = rgbOf(t.variables['--ui-action-primary-fg'] ?? '')
    expect(contrast(accent, onAccent)).toBeGreaterThanOrEqual(4.5)
    for (const surface of surfaces) {
      expect(contrast(accent, surface)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(accent, over(t.ink, 0.06, surface))).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('状态色在每一层面上都不低于 4.5', () => {
    const ok = rgbOf(t.variables['--ui-status-success-fg'] ?? '')
    const danger = rgbOf(t.variables['--ui-status-danger-fg'] ?? '')
    for (const surface of surfaces) {
      for (const status of [ok, danger, t.warn, t.info]) {
        expect(contrast(status, surface)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(status, over(t.ink, 0.06, surface))).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('提示条的字压在提示条的底上不低于 4.5', () => {
    expect(contrast(t.tooltipFg, t.tooltipBg)).toBeGreaterThanOrEqual(4.5)
  })

  it('分隔线在画布和卡片上都看得见', () => {
    expect(contrast(t.line, t.canvas)).toBeGreaterThanOrEqual(1.15)
    expect(contrast(t.line, t.card)).toBeGreaterThanOrEqual(1.15)
  })
})
