import type { Mutation, Query } from './kernel'


export type ExtensionTier = 'builtin' | 'user' | 'dev'

export type ExtensionCondition =
  | { readonly kind: 'ok' }
  | { readonly kind: 'paused'; readonly until: number | null; readonly reason: string | null }
  | { readonly kind: 'stopped'; readonly reason: string | null }
  | { readonly kind: 'replaced'; readonly by: string; readonly reason: null }
  | { readonly kind: 'unavailable'; readonly reason: string | null }
  | { readonly kind: 'notRunning'; readonly reason: string | null }

export interface ExtensionRowFacts {
  readonly id: string
  readonly name: string
  readonly tier: ExtensionTier
  readonly condition: ExtensionCondition
  readonly settings: { readonly scope: 'global' | 'space' } | null
  readonly enabled: boolean | null
  readonly value: Readonly<Record<string, unknown>> | null
}

export interface SettingsSectionFacts {
  readonly id: string
  readonly scope: 'global' | 'space'
  readonly value: Readonly<Record<string, unknown>>
  readonly schema: Readonly<Record<string, unknown>>
}

export interface SettingsWriteTarget {
  readonly id: string
  readonly spaceId?: string
}

export interface ExtensionsBackend {
  rows(spaceId: string): Query<readonly ExtensionRowFacts[]>
  section(id: string, spaceId: string): Query<SettingsSectionFacts>
  readonly setEnabled: Mutation<SettingsWriteTarget & { readonly enabled: boolean; readonly viewSpaceId: string }, void>
  readonly patchSetting: Mutation<SettingsWriteTarget & { readonly key: string; readonly value: unknown; readonly viewSpaceId: string }, void>
  readonly reenable: Mutation<string, void>
}

export const ENABLED_SETTING_KEY = 'enabled'

export function settingKey(id: string, key: string): string {
  return `${id}\u0000${key}`
}
