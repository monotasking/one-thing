import type { ContractClient } from '@onething/client-next/client-next-client'
import type { SettingsContract, SettingsSection } from '@onething/contract/settings'

export async function updateSettingsSection(
  settings: ContractClient<SettingsContract>,
  id: string,
  change: (value: Readonly<Record<string, unknown>>) => Record<string, unknown> | null,
  spaceId?: string,
): Promise<SettingsSection | null> {
  const current = await settings.queries.get({ id, ...(spaceId ? { spaceId } : {}) })
  const patch = change(current.value)
  if (patch === null) return null
  return settings.commands.patch({ id, patch, ...(spaceId ? { spaceId } : {}) })
}

export function settingsChangedFor(payload: unknown, id: string): boolean {
  return typeof payload === 'object' && payload !== null && (payload as { id?: unknown }).id === id
}
