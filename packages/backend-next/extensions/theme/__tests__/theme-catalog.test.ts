import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { THEME_MODES } from '@onething/contract/theme'
import { BUILTIN_THEMES, DEFAULT_THEME_ID, findBuiltinTheme, themeHasMode, themeSummaryOf, themeVariables } from '../theme-catalog.js'
import golden from './__fixtures__/theme-golden.json' with { type: 'json' }

function digestOf(variables: Record<string, string>): { count: number; sha256: string } {
  const entries = Object.entries(variables).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return { count: entries.length, sha256: createHash('sha256').update(JSON.stringify(entries)).digest('hex') }
}

const INHERITED_THEMES = BUILTIN_THEMES.filter((theme) => theme.id !== DEFAULT_THEME_ID)

describe('搬来的十八套主题钉在金样上:flexoki 与 gruvbox-light 的浅色档按 base46 重映射,其余与旧后端逐字相同', () => {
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

describe('架子在浅色档不另起一档', () => {
  it.each(BUILTIN_THEMES.filter((theme) => themeHasMode(theme, 'light')).map((theme) => theme.id))('%s 跟卡片同色', (id) => {
    expect(themeVariables(findBuiltinTheme(id)!, 'light')['--role-shelf']).toBeUndefined()
  })
})
