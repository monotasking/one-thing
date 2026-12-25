import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ThemeContract, ThemeState } from '@onething/contract/theme'
import { describe, expect, it } from 'vitest'
import { fakeFeed } from './__fixtures__/settings-fakes'
import { NextThemeSettings, themeMetaOf } from './theme-settings-next'

const SUMMARY = { id: 'flexoki', name: 'Flexoki', colorScheme: 'both' as const, preview: { background: '#1', sidebar: '#2', accent: '#3', text: '#4' } }

function fakeTheme() {
  const state: ThemeState = { preference: 'system', lightThemeId: 'flexoki', darkThemeId: 'flexoki', accent: 'theme' }
  const sets: unknown[] = []
  const theme = {
    queries: {
      state: async () => ({ ...state }),
      list: async () => ({ themes: [SUMMARY], accents: [{ id: 'purple', light: '#5E409D', dark: '#8B7EC8' }] }),
    },
    commands: {
      set: async (input: Partial<ThemeState>) => {
        sets.push(input)
        Object.assign(state, input)
        return { ...state }
      },
    },
  } as unknown as ContractClient<ThemeContract>
  return { theme, sets }
}

describe('设置页主题一节(新后端)', () => {
  it('读:明暗偏好、两档主题、主题名册与强调色(当前值与七种预设的色块)', async () => {
    const fake = fakeTheme()
    const backend = new NextThemeSettings({ theme: async () => fake.theme, stream: () => fakeFeed().feed })
    expect(await backend.read()).toEqual({
      mode: 'system',
      lightThemeId: 'flexoki',
      darkThemeId: 'flexoki',
      themes: [themeMetaOf(SUMMARY)],
      accent: { value: 'theme', swatches: [{ id: 'purple', light: '#5E409D', dark: '#8B7EC8' }] },
    })
  })

  it('主题名册换成界面用的形状,预览四色对上', () => {
    expect(themeMetaOf(SUMMARY)).toEqual({ id: 'flexoki', name: 'Flexoki', type: 'full', source: 'builtin', colorScheme: 'both', previewColors: { bg: '#1', sidebar: '#2', accent: '#3', text: '#4' } })
  })

  it('主题给了浅色那一面的预览就一起带上', () => {
    const light = { background: '#5', sidebar: '#6', accent: '#7', text: '#8' }
    expect(themeMetaOf({ ...SUMMARY, lightPreview: light }).lightPreviewColors).toEqual({ bg: '#5', sidebar: '#6', accent: '#7', text: '#8' })
    expect(themeMetaOf(SUMMARY).lightPreviewColors).toBeUndefined()
  })

  it('四条写路各只改自己那一格', async () => {
    const fake = fakeTheme()
    const backend = new NextThemeSettings({ theme: async () => fake.theme, stream: () => fakeFeed().feed })
    await backend.setMode('dark')
    await backend.setLightTheme('github-light')
    await backend.setDarkTheme('dracula')
    await backend.setAccent('green')
    expect(fake.sets).toEqual([{ preference: 'dark' }, { lightThemeId: 'github-light' }, { darkThemeId: 'dracula' }, { accent: 'green' }])
  })

  it('认不出的强调色不发出去', async () => {
    const fake = fakeTheme()
    const backend = new NextThemeSettings({ theme: async () => fake.theme, stream: () => fakeFeed().feed })
    await expect(backend.setAccent('gold')).rejects.toThrow()
    expect(fake.sets).toEqual([])
  })

  it('theme.changed 与断线重连都通知重读,退订之后不再通知', async () => {
    const fake = fakeTheme()
    const feed = fakeFeed()
    const backend = new NextThemeSettings({ theme: async () => fake.theme, stream: () => feed.feed })
    let changed = 0
    const off = await backend.listen(() => void changed++)
    feed.signal('theme.changed', {})
    feed.ready(true)
    feed.ready(false)
    expect(changed).toBe(2)
    off()
    feed.signal('theme.changed', {})
    expect(changed).toBe(2)
  })
})
