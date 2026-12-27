import { DEFAULT_THEME_ID } from '../theme/theme-source'
import type { AppSettings } from '@shared/ipc/settings'
import type { ThemeMeta } from '@shared/ipc/themes'


export type ThemeMode = AppSettings['theme']

export type ThemeRow = ThemeMeta & { readonly lightPreviewColors?: ThemeMeta['previewColors'] }

export interface ThemeSettingsView {
  mode: ThemeMode
  lightThemeId: string
  darkThemeId: string
  themes: ThemeRow[]
  accent?: AccentView
}

export interface AccentSwatch {
  readonly id: string
  readonly light: string
  readonly dark: string
}

export interface AccentView {
  readonly value: string
  readonly swatches: readonly AccentSwatch[]
}

export function projectThemeSettings(
  settings: Pick<AppSettings, 'theme' | 'general'>,
  themes: readonly ThemeMeta[],
): ThemeSettingsView {
  return {
    mode: settings.theme === 'light' || settings.theme === 'dark' ? settings.theme : 'system',
    lightThemeId: settings.general?.lightThemeId || DEFAULT_THEME_ID,
    darkThemeId: settings.general?.darkThemeId || DEFAULT_THEME_ID,
    themes: [...themes],
  }
}

export function themesFor(
  themes: readonly ThemeRow[],
  mode: 'light' | 'dark',
  current?: string,
): ThemeRow[] {
  const rows = themes.filter((row) => row.colorScheme === mode || row.colorScheme === 'both')
  if (!current || rows.some((row) => row.id === current)) return rows
  return [...rows, { id: current, name: current, type: 'full', source: 'user', colorScheme: mode }]
}

export function patchThemeMode(settings: AppSettings, mode: ThemeMode): AppSettings {
  return { ...settings, theme: mode }
}

export function patchLightTheme(settings: AppSettings, lightThemeId: string): AppSettings {
  return { ...settings, general: { ...settings.general, lightThemeId } }
}

export function patchDarkTheme(settings: AppSettings, darkThemeId: string): AppSettings {
  return { ...settings, general: { ...settings.general, darkThemeId } }
}
