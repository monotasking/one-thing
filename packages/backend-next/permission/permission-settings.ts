import { z } from 'zod'
import type { ExtensionSettingsSpec } from '@onething/contract/extension-manifest'

export const PERMISSION_SETTINGS_ID = 'permissions'

export const PERMISSION_SETTINGS: ExtensionSettingsSpec = {
  version: 1,
  schema: z.object({
    defaultYolo: z.boolean().default(false),
    commandRules: z.record(z.string().min(1), z.array(z.string().min(1))).default({}),
  }),
}

export interface PermissionSettings extends Record<string, unknown> {
  readonly defaultYolo: boolean
  readonly commandRules: Readonly<Record<string, readonly string[]>>
}

export interface PermissionSettingsAccess {
  get(): PermissionSettings
  patch(patch: Partial<PermissionSettings>): Promise<unknown>
}
