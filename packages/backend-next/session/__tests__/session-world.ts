import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { ExtensionHost, type ExtensionDefinition } from '@onething/backend-next/extension'
import { PermissionDesk } from '@onething/backend-next/permission'
import type { Settings } from '@onething/backend-next/settings'
import { ModelCalls } from '@onething/backend-next/provider-call'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { assembleBackend } from '../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../extensions/fake-provider/fake-provider-extension.js'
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
  readonly settings: Settings
  reopen(): Promise<World>
  dispose(): Promise<void>
}

export async function buildWorld(options: { extensions?: ExtensionDefinition[]; executors?: RunExecutor[]; root?: string } = {}): Promise<World> {
  const root = options.root ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-world-')))
  const workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir, { recursive: true })
  const clock = createManualClock(1_000_000)
  const backend = await assembleBackend({
    storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, ...(options.extensions ?? [])],
    defaults: { providerId: 'fake', modelId: 'fake-1' }, clock, http: false,
  })
  for (const executor of options.executors ?? []) backend.executors.register(executor)
  const fake = backend.host.exportsOf('fake-provider') as FakeProviderExports
  return {
    root, workdir, clock, host: backend.host, signals: backend.signals, permissions: backend.permissions, models: backend.models,
    fake: fake.provider, sessions: backend.sessions, storage: backend.storage, settings: backend.settings,
    reopen: async () => {
      await backend.dispose()
      return buildWorld({ ...options, root })
    },
    dispose: async () => {
      await backend.dispose()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}
