import { spacesRouter } from '@shared/ipc/spaces'
import type { SpacesPort } from './spaces-port'

export async function legacySpacesPort(): Promise<SpacesPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const spacesApi = client.api(spacesRouter)
  return {
    ready: () => whenConnected(),
    list: () => spacesApi.list({}),
    create: (request) => spacesApi.create(request),
    update: (request) => spacesApi.update(request),
    remove: (id) => spacesApi.remove({ id }),
  }
}
