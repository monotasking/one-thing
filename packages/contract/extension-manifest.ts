import type { Stage } from './stages.js'

export interface StageOrder {
  readonly before?: readonly string[]
  readonly after?: readonly string[]
}

export type ExtensionStorageKind = 'truth' | 'derived'

export interface ExtensionStorageSpec {
  readonly kinds: readonly ExtensionStorageKind[]
}

export interface ExtensionManifest {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly dependencies?: readonly string[]
  readonly stages?: Readonly<Partial<Record<Stage, StageOrder>>>
  readonly requires?: readonly string[]
  readonly storage?: ExtensionStorageSpec
}

export const EXTENSION_ID_PATTERN = /^[a-z][a-z0-9-]*$/
