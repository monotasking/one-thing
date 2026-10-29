import type { AppSettings } from '@shared/ipc/settings'
import { refreshThemeFromSettings } from '../theme/theme-source'
import type { ThemeSettingsBackend } from './theme-settings-backend'
import { patchDarkTheme, patchLightTheme, patchThemeMode, projectThemeSettings } from './theme-settings-model'
import { themeSettingsPort } from './theme-settings-port'

async function freshSettings(): Promise<AppSettings> {
  const response = await (await themeSettingsPort()).readSettings()
  if (!response.success || !response.settings) throw new Error(response.error || 'settings.getSettings 未成功')
  return response.settings
}

async function writeOneField(patch: (settings: AppSettings) => AppSettings): Promise<void> {
  const response = await (await themeSettingsPort()).saveSettings(patch(await freshSettings()))
  if (!response.success) throw new Error(response.error || 'settings.saveSettings 未成功')
  await refreshThemeFromSettings()
}

export const legacyThemeSettings: ThemeSettingsBackend = {
  async read() {
    const port = await themeSettingsPort()
    const [settingsResponse, themesResponse] = await Promise.all([port.readSettings(), port.listThemes()])
    if (!settingsResponse.success || !settingsResponse.settings) throw new Error(settingsResponse.error || 'settings.getSettings 未成功')
    return projectThemeSettings(settingsResponse.settings, themesResponse.success ? (themesResponse.themes ?? []) : [])
  },
  setMode: (mode) => writeOneField((settings) => patchThemeMode(settings, mode)),
  setLightTheme: (themeId) => writeOneField((settings) => patchLightTheme(settings, themeId)),
  setDarkTheme: (themeId) => writeOneField((settings) => patchDarkTheme(settings, themeId)),
  setAccent: () => Promise.reject(new Error('旧后端没有强调色')),
  async listen(onChanged) {
    const port = await themeSettingsPort()
    await port.ready()
    return port.onSettingsChanged(onChanged)
  },
}
