import { z } from 'zod'
import type { ExtensionSettingsSpec } from '@onething/contract/extension-manifest'

export const PERMISSION_SETTINGS_ID = 'permissions'

export const PERMISSION_SETTINGS: ExtensionSettingsSpec = {
  version: 1,
  schema: z.object({ defaultYolo: z.boolean().default(false) }),
}

export interface PermissionSettings extends Record<string, unknown> {
  readonly defaultYolo: boolean
}
