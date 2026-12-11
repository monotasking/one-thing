import {
  settingsRouter,
  type AppSettings,
  type GetSettingsResponse,
  type SaveSettingsResponse,
} from '@shared/ipc/settings'
import { themesRouter, type GetThemesResponse } from '@shared/ipc/themes'
import { IPC_CHANNELS } from '@shared/ipc/channels'

export interface ThemeSettingsPort {
  ready(): Promise<unknown>
  readSettings(): Promise<GetSettingsResponse>
  saveSettings(settings: AppSettings): Promise<SaveSettingsResponse>
  listThemes(): Promise<GetThemesResponse>
  onSettingsChanged(callback: () => void): () => void
}

let port: ThemeSettingsPort | undefined

export function configureThemeSettingsPort(next: ThemeSettingsPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<ThemeSettingsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const settingsApi = client.api(settingsRouter)
  const themesApi = client.api(themesRouter)
  return {
    ready: () => whenConnected(),
    readSettings: () => settingsApi.getSettings({}),
    saveSettings: (settings) => settingsApi.saveSettings(settings),
    listThemes: () => themesApi.getAll({}),
    onSettingsChanged: (callback) =>
      client.events.on(IPC_CHANNELS.SETTINGS_CHANGED, () => callback()),
  }
}

let pending: Promise<ThemeSettingsPort> | undefined

export function themeSettingsPort(): Promise<ThemeSettingsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
