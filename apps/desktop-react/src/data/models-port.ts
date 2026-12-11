import { providersRouter, type GetProvidersResponse } from '@shared/ipc/providers'
import { spacesRouter, type SpacesGetProviderSettingsResponse } from '@shared/ipc/spaces'
import { settingsRouter, type GetSettingsResponse } from '@shared/ipc/settings'
import { sessionsRouter, type SessionMutationResponse } from '@shared/ipc/sessions'

export interface ModelsPort {
  ready(): Promise<unknown>
  listProviders(): Promise<GetProvidersResponse>
  readProviderSettings(spaceId: string): Promise<SpacesGetProviderSettingsResponse>
  readSettings(): Promise<GetSettingsResponse>
  updateSessionModel(
    sessionId: string,
    provider: string,
    model: string,
  ): Promise<SessionMutationResponse>
}

let port: ModelsPort | undefined

export function configureModelsPort(next: ModelsPort | undefined): void {
  port = next
}

async function realPort(): Promise<ModelsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const providersApi = client.api(providersRouter)
  const spacesApi = client.api(spacesRouter)
  const settingsApi = client.api(settingsRouter)
  const sessionsApi = client.api(sessionsRouter)
  return {
    ready: () => whenConnected(),
    listProviders: () => providersApi.list({}),
    readProviderSettings: (spaceId) => spacesApi.getProviderSettings({ id: spaceId }),
    readSettings: () => settingsApi.getSettings({}),
    updateSessionModel: (sessionId, provider, model) =>
      sessionsApi.updateModel({ sessionId, provider, model }),
  }
}

let pending: Promise<ModelsPort> | undefined

export function modelsPort(): Promise<ModelsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
