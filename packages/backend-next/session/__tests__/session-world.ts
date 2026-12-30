import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { vi } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import type { CredentialsPools } from '@onething/backend-next/credentials'
import { ExtensionHost, type LoadableExtension } from '@onething/backend-next/extension'
import type { HttpServerAddress } from '@onething/backend-next/http-server'
import type { Inbox } from '@onething/backend-next/inbox'
import type { JobRunner } from '@onething/backend-next/job'
import type { Logger } from '@onething/backend-next/logging'
import type { DetachedCalls } from '@onething/backend-next/process'
import { PermissionDesk } from '@onething/backend-next/permission'
import type { Settings } from '@onething/backend-next/settings'
import { ModelCalls, type ProviderRegistry } from '@onething/backend-next/provider-call'
import { SignalBus } from '@onething/backend-next/signal'
import type { Spaces } from '@onething/backend-next/space'
import { Storage } from '@onething/backend-next/storage'
import { assembleBackend } from '../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../extensions/fake-provider/fake-provider-extension.js'
import type { Session } from '../session-commands.js'
import type { RunExecutor } from '../session-run.js'
import { Sessions } from '../session-sessions.js'

export interface World {
  readonly root: string
  readonly workdir: string
  readonly clock: ManualClock
  readonly host: ExtensionHost
  readonly signals: SignalBus
  readonly permissions: PermissionDesk
  readonly models: ModelCalls
  readonly providers: ProviderRegistry
  readonly fake: FakeProviderExports['provider']
  readonly sessions: Sessions
  readonly spaces: Spaces
  readonly storage: Storage
  readonly settings: Settings
  readonly inbox: Inbox
  readonly jobs: JobRunner
  readonly credentials: CredentialsPools
  readonly calls: DetachedCalls
  readonly address: HttpServerAddress | null
  reopen(options?: { readonly offlineMs?: number }): Promise<World>
  crash(): Promise<World>
  dispose(): Promise<void>
}

export const OWN_PROCESS_ENV = 'ONETHING_TEST_EXTENSIONS_IN_OWN_PROCESS'

export interface WorldOptions {
  readonly extensions?: LoadableExtension[]
  readonly executors?: RunExecutor[]
  readonly root?: string
  readonly clock?: ManualClock
  readonly http?: boolean
  readonly log?: Logger
  readonly textsRoot?: string
  readonly launchedBy?: string
}

const EXTENSIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../extensions')

const ownProcessFile = (id: string): string | null => (process.env[OWN_PROCESS_ENV] === '1' ? path.join(EXTENSIONS_DIR, id, `${id}-extension.ts`) : null)

export async function buildWorld(options: WorldOptions = {}): Promise<World> {
  const root = options.root ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-world-')))
  const workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir, { recursive: true })
  const clock = options.clock ?? createManualClock(1_000_000)
  const backend = await assembleBackend({
    storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, ...(options.extensions ?? [])],
    defaults: { providerId: 'fake', modelId: 'fake-1' }, clock, http: options.http === true ? {} : false, ...(options.log === undefined ? {} : { log: options.log }),
    ...(options.textsRoot === undefined ? {} : { textsRoot: options.textsRoot }), ownProcessFile, launchedBy: options.launchedBy,
  })
  for (const executor of options.executors ?? []) backend.executors.register(executor)
  const fake = backend.host.exportsOf('fake-provider') as FakeProviderExports
  return {
    root, workdir, clock, host: backend.host, signals: backend.signals, permissions: backend.permissions, models: backend.models, providers: backend.providers,
    fake: fake.provider, sessions: backend.sessions, spaces: backend.spaces, storage: backend.storage, settings: backend.settings, inbox: backend.inbox, jobs: backend.jobs, credentials: backend.credentials, calls: backend.calls, address: backend.address(),
    reopen: async (reopenOptions = {}) => {
      await backend.dispose()
      return buildWorld({ ...options, root, clock: createManualClock(clock.now() + (reopenOptions.offlineMs ?? 0)) })
    },
    crash: async () => {
      const store = path.join(root, 'store')
      const snapshot = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-crash-'))
      await fs.cp(store, snapshot, { recursive: true })
      await backend.dispose()
      await fs.rm(store, { recursive: true, force: true })
      await fs.cp(snapshot, store, { recursive: true })
      await fs.rm(snapshot, { recursive: true, force: true })
      return buildWorld({ ...options, root, clock: createManualClock(clock.now()) })
    },
    dispose: async () => {
      await backend.dispose()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}

export interface SteeredTurn {
  readonly runId: string
  readonly openerId: string
  readonly steerId: string
}

export async function turnWithSteering(world: World, session: Session): Promise<SteeredTurn> {
  world.fake.script([
    { parts: [{ kind: 'text', text: '先做第一步', chunkSize: 100, paceMs: 1_000 }], toolCalls: [{ id: 'steer-read', name: 'read', args: { path: 'missing.txt' } }] },
    { parts: [{ kind: 'text', text: '收到补充' }] },
  ])
  const opened = await session.send({ text: '开始' })
  const pausedInFirstRequest = (): boolean => world.clock.pendingTimers() > 0 && session.fold().messages.some((m) => m.role === 'assistant' && m.id === opened.runId && m.requests >= 1)
  for (let attempt = 0; !pausedInFirstRequest(); attempt++) {
    if (attempt > 400) throw new Error('第一次请求没停在节拍上')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  const steered = await session.send({ text: '补充一句' })
  world.clock.advance(1_000)
  await session.idle()
  return { runId: opened.runId, openerId: opened.messageId, steerId: steered.messageId }
}

export interface LedgerReads<T> {
  readonly result: T
  readonly reads: number
  readonly parsedLines: number
}

export async function ledgerReadsOf<T>(file: string, task: () => Promise<T>): Promise<LedgerReads<T>> {
  const probe = await fs.open(file, 'r')
  const handleProto = Object.getPrototypeOf(probe) as { readFile(...args: unknown[]): Promise<unknown> }
  await probe.close()
  const handleRead = vi.spyOn(handleProto, 'readFile')
  const fileRead = vi.spyOn(fs, 'readFile')
  const parse = vi.spyOn(JSON, 'parse')
  try {
    const result = await task()
    const reads = handleRead.mock.calls.length + fileRead.mock.calls.filter(([target]) => String(target) === file).length
    const parsedLines = parse.mock.calls.filter(([text]) => typeof text === 'string' && text.startsWith('{"seq":')).length
    return { result, reads, parsedLines }
  } finally {
    handleRead.mockRestore()
    fileRead.mockRestore()
    parse.mockRestore()
  }
}

