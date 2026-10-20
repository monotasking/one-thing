import type { PermissionTable } from './permission-table.js'

export interface SandboxRules {
  readonly allowWrite: readonly string[]
  readonly denyWrite: readonly string[]
  readonly denyRead: readonly string[]
}

export function sandboxRules(table: PermissionTable): SandboxRules {
  const sensitive = [...table.sensitive, ...table.sensitiveNamePrefixes.map((prefix) => `${prefix}*`)]
  return { allowWrite: table.writable, denyWrite: [...sensitive, ...table.writeProtected], denyRead: sensitive }
}
