import { describe, expect, it } from 'vitest'
import { findBuiltinTheme, themeVariables } from '../theme-catalog.js'
import { colorToHex, contrastRatio, parseCssColor, resolveColorOverBackground, rgbaFromCssColor, toOklch } from '../theme-color-math.js'

const BASE46_LIGHT = [
  { id: 'flexoki', black: '#FFFCF0', darkerBlack: '#F7F4E9', black2: '#F2EFE4', line: '#D6D4CA' },
  { id: 'gruvbox-light', black: '#F2E5BC', darkerBlack: '#E8DBB2', black2: '#E3D6AD', line: '#DED1A8' },
] as const

function contrast(foreground: string, background: string): number {
  return contrastRatio(parseCssColor(foreground)!, parseCssColor(background)!)
}

function tinted(tint: string, alpha: number, surface: string): string {
  return colorToHex(resolveColorOverBackground(rgbaFromCssColor(tint, alpha), surface)!)
}

function hueGap(first: string, second: string): number {
  const gap = Math.abs(toOklch(first)!.h! - toOklch(second)!.h!)
  return Math.min(gap, 360 - gap)
}

describe.each(BASE46_LIGHT)('$id 的浅色档', (expected) => {
  const variables = themeVariables(findBuiltinTheme(expected.id)!, 'light')
  const role = (name: string) => variables[`--role-${name}`] ?? ''
  const selectedOn = (surface: string) => tinted(role('sel-tint'), 0.1, surface)

  it('面层与线逐格取 base46 的值', () => {
    expect(role('canvas')).toBe(expected.black)
    expect(role('card')).toBe(expected.black)
    expect(role('inset')).toBe(expected.darkerBlack)
    expect(role('raised')).toBe(expected.black2)
    expect(role('strip')).toBe(expected.black2)
    expect(role('line')).toBe(expected.line)
  })

  it('架子不另起一档,跟卡片同色', () => {
    expect(variables['--role-shelf']).toBeUndefined()
  })

  it('主题文件自己的页面与侧栏映射和角色表说同一句话', () => {
    expect(variables['--ui-surface-app-bg']).toBe(expected.black)
    expect(variables['--ui-surface-sidebar-bg']).toBe(expected.darkerBlack)
  })

  it('选中底留在底色的色相上,不被叠成灰或橄榄', () => {
    for (const surface of [expected.black, expected.darkerBlack]) {
      const selected = selectedOn(surface)
      expect(hueGap(selected, surface)).toBeLessThanOrEqual(5)
      expect(toOklch(selected)!.c!).toBeGreaterThanOrEqual(toOklch(surface)!.c! * 0.7)
    }
  })

  it('选中底在侧栏上看得出来,也比悬停底重', () => {
    const selected = selectedOn(expected.darkerBlack)
    const hovered = tinted(variables['--ui-text-primary-fg'] ?? '', 0.06, expected.darkerBlack)
    expect(contrast(selected, expected.darkerBlack)).toBeGreaterThanOrEqual(1.15)
    expect(contrast(selected, hovered)).toBeGreaterThanOrEqual(1.06)
  })

  it('三档要读的字压在每一层面和选中底上都不低于 4.5', () => {
    const inks = [variables['--ui-text-primary-fg'] ?? '', variables['--ui-text-secondary-fg'] ?? '', role('ink-3')]
    for (const surface of [expected.black, expected.darkerBlack, expected.black2, selectedOn(expected.darkerBlack)]) {
      for (const ink of inks) expect(contrast(ink, surface)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('强调色当字压在页面和侧栏上不低于 4.5', () => {
    const accent = variables['--ui-action-primary-bg'] ?? ''
    expect(contrast(accent, expected.black)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(accent, expected.darkerBlack)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('flexoki 的深色档', () => {
  it('不带角色表,照旧走主题管线', () => {
    const variables = themeVariables(findBuiltinTheme('flexoki')!, 'dark')
    expect(Object.keys(variables).filter((name) => name.startsWith('--role-'))).toEqual([])
  })
})
