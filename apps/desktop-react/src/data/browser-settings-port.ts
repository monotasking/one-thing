import {
  settingsRouter,
  type AppSettings,
  type GetSettingsResponse,
  type SaveSettingsResponse,
} from '@shared/ipc/settings'

export interface BrowserSettingsPort {
  ready(): Promise<unknown>
  readSettings(): Promise<GetSettingsResponse>
  saveSettings(settings: AppSettings): Promise<SaveSettingsResponse>
}

let port: BrowserSettingsPort | undefined

export function configureBrowserSettingsPort(next: BrowserSettingsPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<BrowserSettingsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const api = client.api(settingsRouter)
  return {
    ready: () => whenConnected(),
    readSettings: () => api.getSettings({}),
    saveSettings: (settings) => api.saveSettings(settings),
  }
}

let pending: Promise<BrowserSettingsPort> | undefined

export function browserSettingsPort(): Promise<BrowserSettingsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
