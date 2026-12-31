import { z } from 'zod'
import type { ProvidedProviderGiven } from './extension-models.js'
import type { SettingsScope } from './settings.js'
import type { Stage } from './stages.js'

export interface StageOrder {
  readonly before?: readonly string[]
  readonly after?: readonly string[]
}

export type ExtensionStorageKind = 'truth' | 'derived' | 'placed'

export interface ExtensionStorageSpec {
  readonly kinds: readonly ExtensionStorageKind[]
}

export interface ExtensionSettingsSpec {
  readonly version: number
  readonly scope?: SettingsScope
  readonly schema: z.ZodType
  readonly migrate?: (value: Record<string, unknown>, fromVersion: number) => Record<string, unknown>
}

export const extensionSecretSchema = z.strictObject({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, '密钥名只能用字母、数字和下划线,不以数字开头'), title: z.string().optional(), description: z.string().optional() })

export type ExtensionSecretSpec = z.infer<typeof extensionSecretSchema>

export interface ExtensionManifest {
  readonly id: string
  readonly name: string
  readonly family?: string
  readonly version: string
  readonly description: string
  readonly provider?: boolean
  readonly dependencies?: readonly string[]
  readonly stages?: Readonly<Partial<Record<Stage, StageOrder>>>
  readonly requires?: readonly string[]
  readonly storage?: ExtensionStorageSpec
  readonly settings?: ExtensionSettingsSpec
  readonly secrets?: readonly ExtensionSecretSpec[]
  readonly provides?: { readonly provider: ProvidedProviderGiven }
  readonly replaces?: readonly string[]
  readonly channels?: readonly string[]
  readonly texts?: readonly string[]
  readonly memory?: { readonly system?: Readonly<Record<string, string>>; readonly turn?: Readonly<Record<string, string>> }
}

export const EXTENSION_ID_PATTERN = /^[a-z][a-z0-9-]*$/
