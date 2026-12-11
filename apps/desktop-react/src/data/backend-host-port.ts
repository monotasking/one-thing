import {
  settingsRouter,
  type AppSettings,
  type GetSettingsResponse,
  type SaveSettingsResponse,
} from '@shared/ipc/settings'
import type { BackendHostState, ClientActionDone } from '@shared/contracts/client-action'

export interface BackendHostPort {
  available(): boolean
  readState(): Promise<BackendHostState | undefined>
  onState(listener: (state: BackendHostState) => void): () => void
  restart(): Promise<ClientActionDone>
  revealLog(): Promise<ClientActionDone>
  readSettings(): Promise<GetSettingsResponse>
  saveSettings(settings: AppSettings): Promise<SaveSettingsResponse>
}

let port: BackendHostPort | undefined
let pending: Promise<BackendHostPort> | undefined

export function configureBackendHostPort(next: BackendHostPort | undefined): void {
  port = next
  pending = undefined
}

export function backendHostPort(): Promise<BackendHostPort> {
  if (port) return Promise.resolve(port)
  pending ??= Promise.all([import('../platform/host'), import('../platform/connection')]).then(([host, connection]) => {
    const settingsApi = async () => (await connection.onethingClient()).api(settingsRouter)
    return {
      available: () => host.canSeeBackendProcess(),
      readState: () => host.readBackendHostState(),
      onState: listener => host.onBackendHostStateChange(listener),
      restart: () => host.restartBackendViaHost(),
      revealLog: () => host.revealBackendLogViaHost(),
      readSettings: async () => (await settingsApi()).getSettings({}),
      saveSettings: async settings => (await settingsApi()).saveSettings(settings),
    } satisfies BackendHostPort
  }).catch(error => {
    pending = undefined
    throw error
  })
  return pending
}
