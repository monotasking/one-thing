import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { THEME_MODES } from '@onething/contract/theme'
import { BUILTIN_THEMES, DEFAULT_THEME_ID, findBuiltinTheme, themeHasMode, themeSummaryOf, themeVariables } from '../theme-catalog.js'
import { toOklch } from '../theme-color-math.js'
import golden from './__fixtures__/theme-golden.json' with { type: 'json' }

function digestOf(variables: Record<string, string>): { count: number; sha256: string } {
  const entries = Object.entries(variables).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return { count: entries.length, sha256: createHash('sha256').update(JSON.stringify(entries)).digest('hex') }
}

const INHERITED_THEMES = BUILTIN_THEMES.filter((theme) => theme.id !== DEFAULT_THEME_ID)

describe('搬来的十八套主题钉在金样上:八套浅色主题带自己的面层角色,深色档与旧后端逐字相同', () => {
  it('顺序、名字、明暗档与预览四色都和金样一样', () => {
    expect(INHERITED_THEMES.map(themeSummaryOf)).toEqual(golden.list)
  })

  it.each(INHERITED_THEMES.flatMap((theme) => THEME_MODES.map((mode) => [theme.id, mode] as const)))(
    '%s 的 %s 档颜色表与金样逐键相等',
    (id, mode) => {
      const theme = findBuiltinTheme(id)
      expect(theme).toBeDefined()
      expect(digestOf(themeVariables(theme!, mode))).toEqual(golden.tables[`${id}:${mode}` as keyof typeof golden.tables])
    },
  )
})

describe('主题的明暗档', () => {
  it('缺省主题两档都有', () => {
    const fallback = findBuiltinTheme(DEFAULT_THEME_ID)!
    expect(themeHasMode(fallback, 'light')).toBe(true)
    expect(themeHasMode(fallback, 'dark')).toBe(true)
  })

  it('只有深色的主题不能当浅色用,只有浅色的不能当深色用', () => {
    expect(themeHasMode(findBuiltinTheme('dracula')!, 'light')).toBe(false)
    expect(themeHasMode(findBuiltinTheme('github-light')!, 'dark')).toBe(false)
  })
})

function lightnessOf(color: string): number {
  return toOklch(color)!.l!
}

describe.each(BUILTIN_THEMES.filter((theme) => themeHasMode(theme, 'light')).map((theme) => theme.id))('%s 的浅色档越浮越亮', (id) => {
  const variables = themeVariables(findBuiltinTheme(id)!, 'light')
  const surface = (role: string) => lightnessOf(variables[`--role-${role}`]!)

  it('卡片不比画布暗,浮层不比卡片暗', () => {
    expect(surface('card')).toBeGreaterThanOrEqual(surface('canvas'))
    expect(surface('raised')).toBeGreaterThanOrEqual(surface('card'))
  })

  it('侧栏与内嵌面比画布暗一档', () => {
    expect(surface('inset')).toBeLessThan(surface('canvas'))
  })

  it('画布就是主题的聊天底色', () => {
    expect(variables['--role-canvas']!.toUpperCase()).toBe(variables['--bg-chat']!.toUpperCase())
  })
})
