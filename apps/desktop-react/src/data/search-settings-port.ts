import { searchRouter, type SearchModelResponse, type SearchStorageResponse } from '@shared/ipc/search'
import {
  settingsRouter,
  type AppSettings,
  type GetSettingsResponse,
  type SaveSettingsResponse,
} from '@shared/ipc/settings'

export interface SearchSettingsPort {
  ready(): Promise<unknown>
  readSettings(): Promise<GetSettingsResponse>
  saveSettings(settings: AppSettings): Promise<SaveSettingsResponse>
  downloadModel(): Promise<SearchModelResponse>
  cancelModelDownload(): Promise<SearchModelResponse>
  removeModel(): Promise<SearchModelResponse>
  storage(): Promise<SearchStorageResponse>
}

let port: SearchSettingsPort | undefined

export function configureSearchSettingsPort(next: SearchSettingsPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<SearchSettingsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const api = client.api(settingsRouter)
  const search = client.api(searchRouter)
  return {
    ready: () => whenConnected(),
    readSettings: () => api.getSettings({}),
    saveSettings: (settings) => api.saveSettings(settings),
    downloadModel: () => search.semanticModelDownload({}),
    cancelModelDownload: () => search.semanticModelCancel({}),
    removeModel: () => search.semanticModelRemove({}),
    storage: () => search.storage({}),
  }
}

let pending: Promise<SearchSettingsPort> | undefined

export function searchSettingsPort(): Promise<SearchSettingsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
