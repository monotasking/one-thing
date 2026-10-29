import type { ThemeMode, ThemeSettingsView } from './theme-settings-model'

export interface ThemeSettingsBackend {
  read(): Promise<ThemeSettingsView>
  setMode(mode: ThemeMode): Promise<void>
  setLightTheme(themeId: string): Promise<void>
  setDarkTheme(themeId: string): Promise<void>
  setAccent(accent: string): Promise<void>
  listen(onChanged: () => void): Promise<() => void>
}
