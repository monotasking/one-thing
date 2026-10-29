import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ThemeContract, ThemeMode, ThemeState } from '@onething/contract/theme'
import { afterEach, describe, expect, it } from 'vitest'
import { resetThemeSourceForTest, themeProbe } from '../../theme/theme-source'
import { fakeFeed, tick } from './__fixtures__/settings-fakes'
import { NextThemeColors, modeFor } from './theme-colors-next'

afterEach(() => {
  resetThemeSourceForTest()
})

function fakeTheme(initial: Partial<ThemeState> = {}) {
  const state: ThemeState = { preference: 'system', lightThemeId: 'flexoki', darkThemeId: 'flexoki', accent: 'theme', ...initial }
  const asked: ThemeMode[] = []
  const pending: Array<() => void> = []
  const control = { fail: false, hold: false }
  const theme = {
    queries: {
      state: async () => ({ ...state }),
      colors: async ({ mode }: { mode: ThemeMode }) => {
        asked.push(mode)
        if (control.fail) throw new Error('后端没答')
        const themeId = mode === 'light' ? state.lightThemeId : state.darkThemeId
        const accent = state.accent
        if (control.hold) await new Promise<void>((resolve) => pending.push(resolve))
        return { themeId, mode, accent, variables: { '--bg-app': `${themeId}-${mode}-${accent}` } }
      },
    },
  } as unknown as ContractClient<ThemeContract>
  return { theme, state, asked, pending, control }
}

function rig(initial: Partial<ThemeState> = {}, system: ThemeMode = 'dark') {
  const fake = fakeTheme(initial)
  const feed = fakeFeed()
  const host = { mode: system, listeners: new Set<(mode: ThemeMode) => void>() }
  const colors = new NextThemeColors({
    theme: async () => fake.theme,
    stream: () => feed.feed,
    systemTheme: () => host.mode,
    onSystemThemeChanged: (callback) => {
      host.listeners.add(callback)
      return () => void host.listeners.delete(callback)
    },
  })
  const flipSystem = (mode: ThemeMode) => {
    host.mode = mode
    for (const listener of host.listeners) listener(mode)
  }
  return { fake, feed, colors, flipSystem, host }
}

describe('新后端的颜色来源', () => {
  it('跟随系统时按系统明暗要那一档的颜色表,贴到页面上', async () => {
    const { colors, fake } = rig({}, 'dark')
    const probe = await colors.start()
    expect(fake.asked).toEqual(['dark'])
    expect(probe).toMatchObject({ applied: true, themeId: 'flexoki', mode: 'dark', source: 'core' })
    expect(getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim()).toBe('flexoki-dark-theme')
    expect(document.documentElement.getAttribute('data-color-mode')).toBe('dark')
    colors.close()
  })

  it('偏好固定时不看系统', () => {
    expect(modeFor('light', 'dark')).toBe('light')
    expect(modeFor('system', 'dark')).toBe('dark')
  })

  it('收到 theme.changed 就重取一遍', async () => {
    const { colors, fake, feed } = rig({ preference: 'light' })
    await colors.start()
    fake.state.accent = 'purple'
    feed.signal('theme.changed', { ...fake.state })
    await tick()
    await tick()
    expect(getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim()).toBe('flexoki-light-purple')
    colors.close()
  })

  it('系统明暗变了:跟随系统时重取,偏好固定时不动', async () => {
    const following = rig({}, 'light')
    await following.colors.start()
    following.flipSystem('dark')
    await tick()
    await tick()
    expect(following.fake.asked).toEqual(['light', 'dark'])
    following.colors.close()

    const fixed = rig({ preference: 'light' }, 'light')
    await fixed.colors.start()
    fixed.flipSystem('dark')
    await tick()
    expect(fixed.fake.asked).toEqual(['light'])
    fixed.colors.close()
  })

  it('断线重连之后重取一遍,第一次连上不重复取', async () => {
    const { colors, fake, feed } = rig({ preference: 'light' })
    await colors.start()
    feed.ready(true)
    await tick()
    expect(fake.asked).toHaveLength(1)
    feed.ready(false)
    await tick()
    await tick()
    expect(fake.asked).toHaveLength(2)
    colors.close()
  })

  it('先发的那一趟晚回来,不盖住后发的那一趟', async () => {
    const { colors, fake } = rig({ preference: 'light' })
    fake.control.hold = true
    const slow = colors.refresh()
    await tick()
    fake.control.hold = false
    fake.state.lightThemeId = 'github-light'
    await colors.refresh()
    fake.pending.shift()?.()
    await slow
    expect(themeProbe().themeId).toBe('github-light')
    colors.close()
  })

  it('取不到时不贴、不打标记,原因留在探针上', async () => {
    const { colors, fake } = rig()
    fake.control.fail = true
    const probe = await colors.start()
    expect(probe.applied).toBe(false)
    expect(probe.error).toBe('后端没答')
    expect(document.documentElement.hasAttribute('data-color-mode')).toBe(false)
    colors.close()
  })

  it('关掉之后不再跟着信号与系统明暗走', async () => {
    const { colors, fake, feed, flipSystem } = rig()
    await colors.start()
    colors.close()
    feed.signal('theme.changed', { ...fake.state })
    flipSystem('light')
    await tick()
    expect(fake.asked).toEqual(['dark'])
  })
})
