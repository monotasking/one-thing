import type { ExtensionStorageKind } from '@onething/contract/extension-manifest'
import { STAGES, type Stage, type TransformStage } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { Provider } from '@onething/backend-next/provider'
import type { ExtensionStorageSpace } from '@onething/backend-next/storage'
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

export interface StorageSpaces {
  extensionSpace(extensionId: string, kinds: readonly ExtensionStorageKind[]): ExtensionStorageSpace
}

export interface ExtensionCollections {
  readonly providers: ProviderCollection
  readonly http: HttpMountPoint
  readonly environment: EnvironmentInvalidation
  readonly storage: StorageSpaces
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
  readonly extensions: { use<T extends ExtensionExports>(id: string): T }
  onDispose(fn: () => void | Promise<void>): void
}

export interface ExtensionApiWiring {
  readonly id: string
  readonly log: Logger
  readonly clock: Clock
  readonly files: FileAccess
  readonly storageKinds: readonly ExtensionStorageKind[]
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
    extensions: {
      use: <T extends ExtensionExports>(id: string) => wiring.exportsOf(id) as T,
    },
    onDispose: wiring.onDispose,
  }
}
