import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ThemeSettings } from '../ThemeSettings'
import { configureThemeSettingsPort, type ThemeSettingsPort } from '../../../data/theme-settings-port'
import {
  configureThemeSettingsBackendForTest,
  resetThemeSettingsSourceForTest,
  themeSettingsQuery,
} from '../../../data/theme-settings-source'
import type { ThemeSettingsBackend } from '../../../data/theme-settings-backend'
import type { ThemeSettingsView } from '../../../data/theme-settings-model'
import type { AppSettings } from '@shared/ipc/settings'
import type { ThemeMeta } from '@shared/ipc/themes'
import { t } from '../../../i18n'

vi.mock('../../../theme/theme-source', async () => {
  const actual = await vi.importActual<typeof import('../../../theme/theme-source')>(
    '../../../theme/theme-source',
  )
  return { ...actual, refreshThemeFromSettings: vi.fn(async () => ({ applied: true, count: 1 })) }
})


const THEMES: ThemeMeta[] = [
  { id: 'flexoki', name: 'Flexoki', type: 'full', source: 'builtin', colorScheme: 'both' },
  { id: 'daylight', name: 'Daylight', type: 'full', source: 'builtin', colorScheme: 'light' },
  { id: 'midnight', name: 'Midnight', type: 'full', source: 'user', colorScheme: 'dark' },
]

function settings(over: Partial<AppSettings['general']> = {}): AppSettings {
  return {
    ai: {} as AppSettings['ai'],
    theme: 'system',
    general: {
      animationSpeed: 0.25,
      sendShortcut: 'enter',
      colorTheme: 'purple',
      lightThemeId: 'daylight',
      darkThemeId: 'midnight',
      ...over,
    } as AppSettings['general'],
    tools: {} as AppSettings['tools'],
  }
}

let saved: AppSettings[] = []

function installPort(over: Partial<ThemeSettingsPort> = {}): void {
  configureThemeSettingsPort({
    ready: async () => undefined,
    readSettings: async () => ({ success: true, settings: settings() }),
    saveSettings: async (next) => {
      saved.push(next)
      return { success: true }
    },
    listThemes: async () => ({ success: true, themes: THEMES }),
    onSettingsChanged: () => () => {},
    ...over,
  })
}

beforeEach(() => {
  saved = []
  resetThemeSettingsSourceForTest()
  installPort()
})

afterEach(() => {
  cleanup()
  configureThemeSettingsPort(undefined)
  configureThemeSettingsBackendForTest(undefined)
  resetThemeSettingsSourceForTest()
})

async function pick(rowTestId: string, label: string): Promise<void> {
  const tile = within(screen.getByTestId(rowTestId)).getByRole('radio', { name: label })
  await act(async () => void fireEvent.click(tile))
}

const namesIn = (rowTestId: string) => within(screen.getByTestId(rowTestId)).getAllByRole('radio').map((el) => el.textContent)
const chosenIn = (rowTestId: string) =>
  within(screen.getByTestId(rowTestId)).getAllByRole('radio').find((el) => el.getAttribute('aria-checked') === 'true')

describe('主题这一节', () => {
  it('跟随系统时明暗两档主题都画出来', async () => {
    render(<ThemeSettings />)
    await waitFor(() => expect(themeSettingsQuery.get().data).toBeTruthy())
    expect(screen.getByTestId('theme-mode-row')).toBeTruthy()
    expect(screen.getByTestId('theme-light-row')).toBeTruthy()
    expect(screen.getByTestId('theme-dark-row')).toBeTruthy()
  })

  it('**还没问到就禁着**:一行禁着的控件说的是「还不知道」,不是「你没选过」', () => {
    installPort({ readSettings: () => new Promise(() => {}) })
    render(<ThemeSettings />)
    const mode = within(screen.getByTestId('theme-mode-row')).getAllByRole('radio')
    expect(mode.every((el) => (el as HTMLButtonElement).disabled)).toBe(true)
    expect(screen.queryByTestId('theme-light-row')).toBeNull()
  })

  it('点「深色」发**一次**写,写回去的整份里只有 `theme` 变了', async () => {
    render(<ThemeSettings />)
    await waitFor(() => expect(themeSettingsQuery.get().data).toBeTruthy())

    const group = screen.getByTestId('theme-mode-row')
    await act(async () => void fireEvent.click(within(group).getByRole('radio', { name: 'Dark' })))

    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toEqual({ ...settings(), theme: 'dark' })
  })

  it('浅色主题那一格:只列浅色档的(含 both),选一项写 `general.lightThemeId`', async () => {
    render(<ThemeSettings />)
    await waitFor(() => expect(themeSettingsQuery.get().data).toBeTruthy())

    expect(namesIn('theme-light-row')).toEqual(['Flexoki', 'Daylight'])
    await pick('theme-light-row', 'Flexoki')

    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]?.general.lightThemeId).toBe('flexoki')
    expect(saved[0]?.general.darkThemeId).toBe('midnight')
  })

  it('深色主题那一格同理', async () => {
    render(<ThemeSettings />)
    await waitFor(() => expect(themeSettingsQuery.get().data).toBeTruthy())
    await pick('theme-dark-row', 'Flexoki')
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]?.general.darkThemeId).toBe('flexoki')
  })

  it('**当前 id 不在这一档的名册上**(主题卸载了 / 指着另一档)→ 它补在末尾,选得中', async () => {
    installPort({
      readSettings: async () => ({ success: true, settings: settings({ lightThemeId: 'gone' }) }),
    })
    render(<ThemeSettings />)
    await waitFor(() => expect(themeSettingsQuery.get().data).toBeTruthy())

    expect(chosenIn('theme-light-row')?.textContent).toBe('gone')
    expect(namesIn('theme-light-row')).toEqual(['Flexoki', 'Daylight', 'gone'])
  })

  it('读失败:错话与旧值**并陈**,三行不抹掉', async () => {
    render(<ThemeSettings />)
    await waitFor(() => expect(themeSettingsQuery.get().data).toBeTruthy())
    installPort({ readSettings: async () => ({ success: false, error: '后端说不行' }) })
    await act(async () => void (await themeSettingsQuery.refetch()))

    expect(screen.getByText(/后端说不行/)).toBeTruthy()
    expect(screen.getByTestId('theme-mode-row')).toBeTruthy()
    expect(chosenIn('theme-light-row')?.textContent).toBe('Daylight')
  })
})

describe('强调色这一行', () => {
  function accentBackend(view: Partial<ThemeSettingsView> = {}) {
    const accents: string[] = []
    const current = { value: 'theme' }
    const backend: ThemeSettingsBackend = {
      read: async () => ({
        mode: 'light',
        lightThemeId: 'flexoki',
        darkThemeId: 'flexoki',
        themes: [{ id: 'flexoki', name: 'Flexoki', type: 'full', source: 'builtin', colorScheme: 'both', previewColors: { bg: '#fff', sidebar: '#eee', accent: '#205EA6', text: '#000' } }],
        accent: { value: current.value, swatches: [{ id: 'purple', light: '#5E409D', dark: '#8B7EC8' }, { id: 'green', light: '#66800B', dark: '#879A39' }] },
        ...view,
      }),
      setMode: async () => undefined,
      setLightTheme: async () => undefined,
      setDarkTheme: async () => undefined,
      setAccent: async (accent) => {
        accents.push(accent)
        current.value = accent
      },
      listen: async () => () => undefined,
    }
    configureThemeSettingsBackendForTest(backend)
    return { accents }
  }

  it('后端说得出强调色时才有这一行;跟随主题排第一,预设各带色块', async () => {
    accentBackend()
    render(<ThemeSettings />)
    const row = await screen.findByTestId('theme-accent-row')
    const options = within(row).getAllByRole('radio')
    expect(options.find((option) => option.getAttribute('aria-checked') === 'true')?.getAttribute('data-accent')).toBe('theme')
    expect(options.map((option) => option.getAttribute('aria-label'))).toEqual([t('settings.themeAccentTheme'), t('settings.themeAccentPurple'), t('settings.themeAccentGreen')])
    expect(options.slice(1).map((option) => option.style.getPropertyValue('--dot'))).toEqual(['#5E409D', '#66800B'])
  })

  it('选一种预设就发一次写,行上当场显示新的那一种', async () => {
    const { accents } = accentBackend()
    render(<ThemeSettings />)
    await screen.findByTestId('theme-accent-row')
    await pick('theme-accent-row', t('settings.themeAccentPurple'))
    expect(accents).toEqual(['purple'])
    expect(chosenIn('theme-accent-row')?.getAttribute('aria-label')).toBe(t('settings.themeAccentPurple'))
  })

  it('旧后端说不出强调色,这一行不画', async () => {
    render(<ThemeSettings />)
    await waitFor(() => expect(themeSettingsQuery.get().data).toBeTruthy())
    expect(screen.queryByTestId('theme-accent-row')).toBeNull()
  })
})
