import { filesRouter, type FilesStatResponse } from '@shared/ipc/files'
import { notesRouter, type NotesListResponse, type NotesOpenInAppResponse } from '@shared/ipc/notes'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import {
  settingsRouter,
  type AppSettings,
  type GetSettingsResponse,
  type SaveSettingsResponse,
} from '@shared/ipc/settings'

export interface NotesPort {
  ready(): Promise<unknown>
  list(): Promise<NotesListResponse>
  refresh(): Promise<NotesListResponse>
  openInApp(vaultId: string, path?: string): Promise<NotesOpenInAppResponse>
  readSettings(): Promise<GetSettingsResponse>
  saveSettings(settings: AppSettings): Promise<SaveSettingsResponse>
  stat(path: string): Promise<FilesStatResponse>
  onSettingsChanged(callback: () => void): () => void
}

let port: NotesPort | undefined

export function configureNotesPort(next: NotesPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<NotesPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const notes = client.api(notesRouter)
  const settings = client.api(settingsRouter)
  const files = client.api(filesRouter)
  return {
    ready: () => whenConnected(),
    list: () => notes.list({}),
    refresh: () => notes.refresh({}),
    openInApp: (vaultId, path) => notes.openInApp(path === undefined ? { vaultId } : { vaultId, path }),
    readSettings: () => settings.getSettings({}),
    saveSettings: (next) => settings.saveSettings(next),
    stat: (path) => files.stat({ path }),
    onSettingsChanged: (callback) =>
      client.events.on(IPC_CHANNELS.SETTINGS_CHANGED, () => callback()),
  }
}

let pending: Promise<NotesPort> | undefined

export function notesPort(): Promise<NotesPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
