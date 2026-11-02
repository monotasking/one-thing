import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { Client as ContractHttpClient, Transport as ContractHttpTransport, type ContractClient } from '@onething/client-next/client-next'
import { ContractError } from '@onething/contract/contract-define'
import { settingsContract } from '@onething/contract/settings'
import { themeContract, type ThemeState } from '@onething/contract/theme'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { ACCENT_PRESET_COLORS } from '../theme-accent.js'
import { themeExtension } from '../theme-extension.js'
import golden from './__fixtures__/theme-golden.json' with { type: 'json' }

const worlds: World[] = []

afterEach(async () => {
  for (const world of worlds.splice(0).reverse()) await world.dispose()
})

interface Opened {
  readonly w: World
  readonly theme: ContractClient<typeof themeContract>
  readonly settings: ContractClient<typeof settingsContract>
  readonly changes: ThemeState[]
}

async function open(): Promise<Opened> {
  const w = await buildWorld({ extensions: [themeExtension], http: true })
  worlds.push(w)
  const client = new ContractHttpClient(new ContractHttpTransport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
  const changes: ThemeState[] = []
  w.signals.on('theme.changed', (payload) => changes.push(payload as ThemeState))
  return { w, theme: client.of(themeContract), settings: client.of(settingsContract), changes }
}

async function rejectionCode(attempt: Promise<unknown>): Promise<string | null> {
  try {
    await attempt
    return null
  } catch (error) {
    return error instanceof ContractError ? error.code : String(error)
  }
}

function digestOf(variables: Record<string, string>): { count: number; sha256: string } {
  const entries = Object.entries(variables).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return { count: entries.length, sha256: createHash('sha256').update(JSON.stringify(entries)).digest('hex') }
}

describe('从没存过时', () => {
  it('偏好跟随系统,浅色深色都是 onething,强调色用主题自带的', async () => {
    const { theme } = await open()
    expect(await theme.queries.state({})).toEqual({ preference: 'system', lightThemeId: 'onething', darkThemeId: 'onething', accent: 'theme' })
  })

  it('列表第一项是 onething,后面十八套和旧后端一样;另带七种强调色预设在两档的颜色', async () => {
    const { theme } = await open()
    const listed = await theme.queries.list({})
    expect(listed.themes[0]?.id).toBe('onething')
    expect(listed.themes.slice(1)).toEqual(golden.list)
    expect(listed.accents.map((row) => row.id)).toEqual(['blue', 'purple', 'green', 'orange', 'pink', 'cyan', 'red'])
    expect(listed.accents[1]).toEqual({ id: 'purple', ...ACCENT_PRESET_COLORS.purple })
  })

  it('选了 flexoki 时两档颜色表都和旧后端的 flexoki 逐键相等', async () => {
    const { theme } = await open()
    await theme.commands.set({ lightThemeId: 'flexoki', darkThemeId: 'flexoki' })
    for (const mode of ['light', 'dark'] as const) {
      const colors = await theme.queries.colors({ mode })
      expect(colors).toMatchObject({ themeId: 'flexoki', mode, accent: 'theme' })
      expect(digestOf(colors.variables)).toEqual(golden.tables[`flexoki:${mode}`])
    }
  })
})

describe('改设置', () => {
  it('换浅色主题之后浅色那一档按新主题算,深色不变,发一次 theme.changed', async () => {
    const { theme, changes } = await open()
    const state = await theme.commands.set({ lightThemeId: 'github-light' })
    expect(state).toEqual({ preference: 'system', lightThemeId: 'github-light', darkThemeId: 'onething', accent: 'theme' })
    expect(digestOf((await theme.queries.colors({ mode: 'light' })).variables)).toEqual(golden.tables['github-light:light'])
    expect((await theme.queries.colors({ mode: 'dark' })).themeId).toBe('onething')
    expect(changes).toEqual([state])
  })

  it('只改给了的那几格', async () => {
    const { theme } = await open()
    await theme.commands.set({ darkThemeId: 'dracula', accent: 'green' })
    expect(await theme.commands.set({ preference: 'dark' })).toEqual({ preference: 'dark', lightThemeId: 'onething', darkThemeId: 'dracula', accent: 'green' })
  })

  it('没有的主题、或主题没有那一档,都拒掉,设置不动也不发信号', async () => {
    const { theme, changes } = await open()
    expect(await rejectionCode(theme.commands.set({ lightThemeId: 'no-such-theme' }))).toBe('THEME_NOT_FOUND')
    expect(await rejectionCode(theme.commands.set({ lightThemeId: 'dracula' }))).toBe('THEME_WRONG_MODE')
    expect(await rejectionCode(theme.commands.set({ darkThemeId: 'github-light' }))).toBe('THEME_WRONG_MODE')
    expect(await theme.queries.state({})).toMatchObject({ lightThemeId: 'onething', darkThemeId: 'onething' })
    expect(changes).toEqual([])
  })

  it('设置文件里的主题不在了,颜色落回 onething;直接改设置也发 theme.changed', async () => {
    const { theme, settings, changes } = await open()
    await settings.commands.patch({ id: 'theme', patch: { lightThemeId: 'removed-theme' } })
    expect((await theme.queries.colors({ mode: 'light' })).themeId).toBe('onething')
    expect(changes.at(-1)).toMatchObject({ lightThemeId: 'removed-theme' })
  })
})

describe('强调色', () => {
  it('换成预设之后,强调色与按钮的主色、悬停色都换了,底色不动', async () => {
    const { theme } = await open()
    const before = (await theme.queries.colors({ mode: 'light' })).variables
    await theme.commands.set({ accent: 'purple' })
    const after = await theme.queries.colors({ mode: 'light' })
    expect(after.accent).toBe('purple')
    expect(after.variables['--accent']).toBe(ACCENT_PRESET_COLORS.purple.light)
    expect(after.variables['--ui-action-primary-bg']).not.toBe(before['--ui-action-primary-bg'])
    expect(after.variables['--ui-action-primary-hover-bg']).not.toBe(before['--ui-action-primary-hover-bg'])
    expect(after.variables['--bg-app']).toBe(before['--bg-app'])
  })

  it('深色那一档用亮一档的同色', async () => {
    const { theme } = await open()
    await theme.commands.set({ accent: 'green' })
    expect((await theme.queries.colors({ mode: 'dark' })).variables['--accent']).toBe(ACCENT_PRESET_COLORS.green.dark)
  })

  it('换回跟随主题,颜色表回到主题原样', async () => {
    const { theme } = await open()
    await theme.commands.set({ darkThemeId: 'flexoki' })
    await theme.commands.set({ accent: 'red' })
    await theme.commands.set({ accent: 'theme' })
    expect(digestOf((await theme.queries.colors({ mode: 'dark' })).variables)).toEqual(golden.tables['flexoki:dark'])
  })
})
