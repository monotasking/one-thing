import { backendContract } from '@onething/contract/backend'
import type { Contract } from '@onething/contract/contract-define'
import { type Clock, systemClock } from '@onething/backend-next/clock'
import { ExtensionHost, type ContractHandler, type ExtensionDefinition } from '@onething/backend-next/extension'
import { Dispatcher, HttpServer, type HttpServerAddress } from '@onething/backend-next/http-server'
import { noopLogger, type Logger } from '@onething/backend-next/logging'
import { PermissionDesk } from '@onething/backend-next/permission'
import { ModelCalls, ProviderRegistry } from '@onething/backend-next/provider-call'
import { ExecutorRegistry, Sessions, localExecutor, sessionContractHandlers } from '@onething/backend-next/session'
import { sessionContract } from '@onething/contract/session'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { CORE_TOOLS, Toolkit } from '@onething/backend-next/toolkit'

export interface AssembleOptions {
  readonly storeRoot: string
  readonly extensions: readonly ExtensionDefinition[]
  readonly defaults: { readonly providerId: string; readonly modelId: string }
  readonly clock?: Clock
  readonly log?: Logger
  readonly http?: { readonly host?: string; readonly port?: number; readonly token?: string } | false
  readonly onShutdownRequested?: () => void
}

export class Backend {
  private readonly disposers: Array<() => Promise<void> | void> = []
  private disposed = false

  constructor(
    readonly storage: Storage,
    readonly host: ExtensionHost,
    readonly providers: ProviderRegistry,
    readonly signals: SignalBus,
    readonly models: ModelCalls,
    readonly permissions: PermissionDesk,
    readonly toolkit: Toolkit,
    readonly executors: ExecutorRegistry,
    readonly sessions: Sessions,
    readonly dispatcher: Dispatcher,
    readonly http: HttpServer | null,
    readonly clock: Clock,
    readonly log: Logger,
    readonly startedAt: number,
  ) {}

  own(dispose: () => Promise<void> | void): void {
    if (this.disposed) { void dispose(); return }
    this.disposers.push(dispose)
  }

  address(): HttpServerAddress | null {
    return this.http?.addressOrThrow() ?? null
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    for (const dispose of this.disposers.splice(0).reverse()) {
      try {
        await dispose()
      } catch (err) {
        this.log.warn('dispose failed', { err })
      }
    }
  }
}

export async function assembleBackend(options: AssembleOptions): Promise<Backend> {
  const clock = options.clock ?? systemClock
  const log = options.log ?? noopLogger
  const now = () => clock.now()
  const storage = new Storage({ root: options.storeRoot, log, now })
  await storage.ensureLayout()
  const host = new ExtensionHost({ clock, log })
  const providers = new ProviderRegistry()
  const dispatcher = new Dispatcher(log.child('rpc'))
  host.bindCollections({ providers, contracts: dispatcher })
  host.load(options.extensions)
  const signals = new SignalBus()
  const models = new ModelCalls({ providers, stages: host, signals, log: log.child('models'), now })
  const permissions = new PermissionDesk({ clock, log: log.child('permission') })
  const toolkit = new Toolkit({ coreTools: CORE_TOOLS, stages: host, permissions, log: log.child('toolkit'), clock })
  const executors = new ExecutorRegistry([localExecutor])
  const sessions = await Sessions.open(storage, {
    stages: host, models, toolkit, permissions, executors, signals, defaults: options.defaults,
    extensionsRevision: () => host.list().map((e) => `${e.id}:${e.status}`).join(','), log: log.child('session'), clock,
  })
  const startedAt = now()
  const http = options.http === false ? null : new HttpServer({ storage, dispatcher, sessions, signals, log: log.child('http'), now, ...(options.http ?? {}) })
  const backend = new Backend(storage, host, providers, signals, models, permissions, toolkit, executors, sessions, dispatcher, http, clock, log, startedAt)
  backend.own(() => sessions.close())
  backend.own(() => host.dispose())
  dispatcher.implement(sessionContract, sessionContractHandlers(sessions))
  dispatcher.implement(backendContract, backendContractHandlers(backend, options))
  await host.activateAll()
  if (http !== null) {
    await http.listen()
    backend.own(() => http.close())
  }
  return backend
}

function backendContractHandlers(backend: Backend, options: AssembleOptions): Readonly<Record<string, ContractHandler>> {
  return {
    status: async () => ({
      pid: process.pid,
      startedAt: backend.startedAt,
      storeRoot: backend.storage.root,
      extensions: backend.host.list(),
      contracts: backend.dispatcher.list().map((c: Contract) => c.id),
    }),
    shutdown: async () => {
      options.onShutdownRequested?.()
      return { ok: true as const }
    },
  }
}
