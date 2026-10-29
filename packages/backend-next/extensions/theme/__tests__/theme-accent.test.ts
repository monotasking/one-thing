import { describe, expect, it } from 'vitest'
import { THEME_ACCENT_PRESETS, THEME_MODES } from '@onething/contract/theme'
import { accentOverrides } from '../theme-accent.js'
import { BUILTIN_THEMES, themeVariables } from '../theme-catalog.js'

describe('强调色预设对每一套主题都生效', () => {
  it.each(BUILTIN_THEMES.flatMap((theme) => THEME_MODES.map((mode) => [theme.id, mode] as const)))(
    '%s 的 %s 档换七种预设,按钮主色是七种不同的颜色,底色都不动',
    (id, mode) => {
      const theme = BUILTIN_THEMES.find((row) => row.id === id)!
      const base = themeVariables(theme, mode)
      const primaries = new Set<string>()
      for (const accent of THEME_ACCENT_PRESETS) {
        const tinted = themeVariables(theme, mode, accentOverrides(accent, mode))
        primaries.add(tinted['--ui-action-primary-bg']!)
        expect(tinted['--bg-app'], accent).toBe(base['--bg-app'])
      }
      expect(primaries.size).toBe(THEME_ACCENT_PRESETS.length)
    },
  )

  it('跟随主题时什么都不覆盖', () => {
    expect(accentOverrides('theme', 'light')).toEqual({})
  })

  it('强调色的淡色版本是同一个颜色加透明度', () => {
    expect(accentOverrides('blue', 'light')).toEqual({ accent: '#205EA6', accentMain: '#205EA6', accentSub: 'rgba(32, 94, 166, 0.2)' })
  })
})
