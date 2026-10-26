import { spacesRouter } from '@shared/ipc/spaces'
import type { SpacesPort } from './spaces-port'

/**
 * 工作区端口的**旧后端那一套**(10-26 从 `spaces-port.ts` 原样搬来;冻结,只修 bug —— 新行为落在 `next/spaces-next.ts`)。
 * spaces RPC 域的四条口:`list` / `create` / `update` / `remove`。能做到哪几件见 `LEGACY_SPACES_ABILITIES`(不写 `abilities` = 它)。
 */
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
