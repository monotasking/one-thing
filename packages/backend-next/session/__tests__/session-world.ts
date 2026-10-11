import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { ExtensionHost, type ExtensionDefinition } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk } from '@onething/backend-next/permission'
import { ModelCalls, ProviderRegistry } from '@onething/backend-next/provider-call'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { CORE_TOOLS, Toolkit } from '@onething/backend-next/toolkit'
import { fakeProviderExtension, type FakeProviderExports } from '../../extensions/fake-provider/fake-provider-extension.js'
import { ExecutorRegistry } from '../session-executors.js'
import { localExecutor } from '../session-local-loop.js'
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
  readonly fake: FakeProviderExports['provider']
  readonly sessions: Sessions
  readonly storage: Storage
  reopen(): Promise<World>
  dispose(): Promise<void>
}

export async function buildWorld(options: { extensions?: ExtensionDefinition[]; executors?: RunExecutor[]; root?: string } = {}): Promise<World> {
  const root = options.root ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-world-')))
  const workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir, { recursive: true })
  const clock = createManualClock(1_000_000)
  const log = noopLogger
  const storage = new Storage({ root: path.join(root, 'store'), log, now: () => clock.now() })
  await storage.ensureLayout()
  const host = new ExtensionHost({ clock, log })
  const providers = new ProviderRegistry()
  host.bindCollections({ providers })
  host.load([fakeProviderExtension, ...(options.extensions ?? [])])
  await host.activateAll()
  const fake = host.exportsOf('fake-provider') as FakeProviderExports
  const signals = new SignalBus()
  const models = new ModelCalls({ providers, stages: host, signals, log, now: () => clock.now() })
  const permissions = new PermissionDesk({ clock, log })
  const toolkit = new Toolkit({ coreTools: CORE_TOOLS, stages: host, permissions, log, clock })
  const executors = new ExecutorRegistry([localExecutor, ...(options.executors ?? [])])
  const sessions = await Sessions.open(storage, {
    stages: host, models, toolkit, permissions, executors, signals, defaults: { providerId: 'fake', modelId: 'fake-1' }, extensionsRevision: () => 'r1', log, clock,
  })
  return {
    root, workdir, clock, host, signals, permissions, models, fake: fake.provider, sessions, storage,
    reopen: async () => {
      await sessions.close()
      await host.dispose()
      return buildWorld({ ...options, root })
    },
    dispose: async () => {
      await sessions.close()
      await host.dispose()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}
