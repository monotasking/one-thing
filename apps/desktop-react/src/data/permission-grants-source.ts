import { chooseBackend } from './backends'
import { createMutation, createQuery, type Mutation } from './kernel'
import type { PermissionGrantsBackend } from './permission-grants-backend'
import { permissionGrantsPort } from './permission-grants-port'
import { NextPermissionGrants } from './next/permission-grants-next'
import { notify } from '../services/notify'
import { t } from '../i18n'
import type { PermissionGrantProjection } from '@shared/ipc/permission-grants'

export const permissionGrantsQuery = createQuery<readonly PermissionGrantProjection[]>(
  'permissionGrants.list',
  async () => {
    const port = await permissionGrantsPort()
    const response = await port.list()
    if (!response.success) throw new Error(response.error || 'permissionGrants.list 未成功')
    return [...(response.sessionGrants ?? []), ...(response.workspaceGrants ?? [])].sort(
      (a, b) => b.createdAt - a.createdAt,
    )
  },
)

export function revokeKey(id: string): string {
  return `revoke:${id}`
}

export function revokeAppKey(app: string): string {
  return `revoke-app:${app}`
}

export const revokeGrantMutation: Mutation<string, void> = createMutation<string, void>(
  'permissionGrants.revoke',
  {
    key: (id) => revokeKey(id),
    optimistic: (id) =>
      permissionGrantsQuery.patch((prev) => (prev ?? []).filter((grant) => grant.id !== id)),
    run: async (id) => {
      const port = await permissionGrantsPort()
      const response = await port.revoke(id)
      if (!response.success) throw new Error(response.error || 'permissionGrants.revoke 未成功')
    },
    onError: (error) => {
      notify({
        level: 'error',
        source: 'settings.permissions',
        title: t('permissions.revokeFailed'),
        body: error.message,
        detail: error.message,
      })
    },
    settle: () => permissionGrantsQuery.invalidate(),
  },
)

export const revokeAppGrantsMutation: Mutation<{ app: string; ids: readonly string[] }, void> =
  createMutation<{ app: string; ids: readonly string[] }, void>('permissionGrants.revokeApp', {
    key: (input) => revokeAppKey(input.app),
    run: async ({ ids }) => {
      for (const id of ids) await revokeGrantMutation.run(id)
    },
  })

export interface PermissionGrantGroup {
  app?: string
  grants: readonly PermissionGrantProjection[]
}

export function groupGrantsByApp(
  grants: readonly PermissionGrantProjection[],
): readonly PermissionGrantGroup[] {
  const byApp = new Map<string, PermissionGrantProjection[]>()
  const loose: PermissionGrantProjection[] = []
  for (const grant of grants) {
    if (!grant.app) {
      loose.push(grant)
      continue
    }
    const bucket = byApp.get(grant.app)
    if (bucket) bucket.push(grant)
    else byApp.set(grant.app, [grant])
  }
  const groups: PermissionGrantGroup[] = [...byApp.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([app, list]) => ({ app, grants: list }))
  if (loose.length > 0) groups.push({ grants: loose })
  return groups
}


const legacyGrantsBackend: PermissionGrantsBackend = { appGrants: true }

const builtNext: { current?: NextPermissionGrants } = {}

const legacyGrants = (): PermissionGrantsBackend => legacyGrantsBackend
const nextGrants = (): PermissionGrantsBackend => {
  builtNext.current = new NextPermissionGrants()
  return builtNext.current
}

export function permissionGrantsBackend(): PermissionGrantsBackend {
  return chooseBackend({ legacy: legacyGrants, next: nextGrants })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    permissionGrantsQuery.reset()
    revokeGrantMutation.reset()
    revokeAppGrantsMutation.reset()
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
