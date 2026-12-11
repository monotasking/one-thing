import {
  permissionGrantsRouter,
  type ListPermissionGrantsResponse,
  type PermissionGrantMutationResponse,
} from '@shared/ipc/permission-grants'

export interface PermissionGrantsPort {
  ready(): Promise<unknown>
  list(): Promise<ListPermissionGrantsResponse>
  revoke(id: string): Promise<PermissionGrantMutationResponse>
}

let port: PermissionGrantsPort | undefined

export function configurePermissionGrantsPort(next: PermissionGrantsPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<PermissionGrantsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const api = client.api(permissionGrantsRouter)
  return {
    ready: () => whenConnected(),
    list: () => api.list({}),
    revoke: (id) => api.revoke({ id }),
  }
}

let pending: Promise<PermissionGrantsPort> | undefined

export function permissionGrantsPort(): Promise<PermissionGrantsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
