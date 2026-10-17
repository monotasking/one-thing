import type { ExtensionStorageKind } from '@onething/contract/extension-manifest'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { STAGES, type Stage, type TransformStage } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { Provider } from '@onething/backend-next/provider'
import type { ExtensionStorageSpace } from '@onething/backend-next/storage'
import type { Tool } from '@onething/backend-next/toolkit'
import type { Contract } from '@onething/contract/contract-define'
import type { Hono } from 'hono'
import type { FileAccess } from './extension-files.js'
import type { ExtensionExports, ObserveFn, TransformFn } from './extension-host.js'

export interface ExtensionStagesApi {
  transform<S extends TransformStage>(stage: S, fn: TransformFn<S>): () => void
  observe<S extends Stage>(stage: S, fn: ObserveFn<S>): () => void
}

export interface ProviderCollection {
  register(provider: Provider): () => void
}

export interface HttpMountPoint {
  mount(routes: Hono, contracts?: readonly Contract[]): void
}

export interface EnvironmentInvalidation {
  invalidate(): void
}

export interface ToolRegistrations {
  register(tool: Tool, origin: string): () => void
}

export interface LedgerReads {
  read(sessionId: string, options?: { readonly after?: number }): Promise<readonly SealedSessionRecord[]>
}

export interface SettingsSections {
  get<T extends Record<string, unknown>>(id: string): T
  patch(id: string, patch: Record<string, unknown>): Promise<unknown>
  onChange(id: string, listener: (value: Record<string, unknown>, keys: readonly string[]) => void): () => void
}

export interface ExtensionSettingsApi {
  get<T extends Record<string, unknown>>(): T
  patch(patch: Record<string, unknown>): Promise<void>
  onChange(listener: (value: Record<string, unknown>, keys: readonly string[]) => void): () => void
}

export interface StorageSpaces {
  extensionSpace(extensionId: string, kinds: readonly ExtensionStorageKind[]): ExtensionStorageSpace
}

export interface ExtensionCollections {
  readonly providers: ProviderCollection
  readonly http: HttpMountPoint
  readonly environment: EnvironmentInvalidation
  readonly storage: StorageSpaces
  readonly settings: SettingsSections
  readonly ledger: LedgerReads
  readonly tools: ToolRegistrations
}

export interface ExtensionApi {
  readonly id: string
  readonly log: Logger
  readonly stages: ExtensionStagesApi
  readonly providers: ProviderCollection
  readonly http: HttpMountPoint
  readonly environment: EnvironmentInvalidation
  readonly clock: Clock
  readonly files: FileAccess
  readonly storage: ExtensionStorageSpace
  readonly settings: ExtensionSettingsApi
  readonly ledger: LedgerReads
  readonly tools: { register(tool: Tool): () => void }
  readonly extensions: { use<T extends ExtensionExports>(id: string): T }
  onDispose(fn: () => void | Promise<void>): void
}

export interface ExtensionApiWiring {
  readonly id: string
  readonly log: Logger
  readonly clock: Clock
  readonly files: FileAccess
  readonly storageKinds: readonly ExtensionStorageKind[]
  readonly settingsDeclared: boolean
  readonly registerTransform: (stage: Stage, fn: TransformFn<Stage>) => () => void
  readonly registerObserve: (stage: Stage, fn: ObserveFn<Stage>) => () => void
  readonly exportsOf: (id: string) => ExtensionExports
  readonly onDispose: (fn: () => void | Promise<void>) => void
  readonly collections: () => ExtensionCollections
}

export class ExtensionApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtensionApiError'
  }
}

export function createExtensionApi(wiring: ExtensionApiWiring): ExtensionApi {
  return {
    id: wiring.id,
    log: wiring.log,
    stages: {
      transform: (stage, fn) => {
        if (!STAGES[stage].modes.includes('transform')) throw new ExtensionApiError(`阶段 ${stage} 只能 observe,不能 transform`)
        return wiring.registerTransform(stage, fn as TransformFn<Stage>)
      },
      observe: (stage, fn) => wiring.registerObserve(stage, fn as ObserveFn<Stage>),
    },
    providers: {
      register: (provider) => {
        const unregister = wiring.collections().providers.register(provider)
        wiring.onDispose(unregister)
        return unregister
      },
    },
    http: {
      mount: (routes, contracts) => wiring.collections().http.mount(routes, contracts),
    },
    environment: {
      invalidate: () => wiring.collections().environment.invalidate(),
    },
    clock: wiring.clock,
    files: wiring.files,
    get storage() { return wiring.collections().storage.extensionSpace(wiring.id, wiring.storageKinds) },
    get settings() {
      if (!wiring.settingsDeclared) throw new ExtensionApiError(`扩展 ${wiring.id} 的清单没有声明 settings,不能读写设置`)
      const sections = wiring.collections().settings
      return {
        get: <T extends Record<string, unknown>>() => sections.get<T>(wiring.id),
        patch: async (patch: Record<string, unknown>) => { await sections.patch(wiring.id, patch) },
        onChange: (listener: (value: Record<string, unknown>, keys: readonly string[]) => void) => {
          const off = sections.onChange(wiring.id, listener)
          wiring.onDispose(off)
          return off
        },
      }
    },
    ledger: {
      read: (sessionId, options) => wiring.collections().ledger.read(sessionId, options),
    },
    tools: {
      register: (tool) => {
        const collections = wiring.collections()
        const unregister = collections.tools.register(tool, `ext:${wiring.id}`)
        wiring.onDispose(unregister)
        collections.environment.invalidate()
        return () => {
          unregister()
          collections.environment.invalidate()
        }
      },
    },
    extensions: {
      use: <T extends ExtensionExports>(id: string) => wiring.exportsOf(id) as T,
    },
    onDispose: wiring.onDispose,
  }
}
