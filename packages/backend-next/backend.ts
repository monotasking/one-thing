import os from 'node:os'
import { backendContract } from '@onething/contract/backend'
import { CHANNEL_TEXT_FILES, ChannelProgressWatch, Channels, channelHandleSource, channelNames } from '@onething/backend-next/channel'
import { type Clock, systemClock } from '@onething/backend-next/clock'
import { CredentialsBalance, CredentialsLogin, CredentialsPools, credentialsRoutes } from '@onething/backend-next/credentials'
import { ExtensionHost, ExtensionSpaceScopes, createProviderHooks, defaultTextsRoot, extensionRoutes, loadTexts, nodeFileAccess, type LoadableExtension } from '@onething/backend-next/extension'
import { createHandleSources } from '@onething/backend-next/handle'
import { HttpServer, type HttpServerAddress } from '@onething/backend-next/http-server'
import { Inbox, inboxRoutes } from '@onething/backend-next/inbox'
import { JobRunner, jobRoutes, workflowProgram } from '@onething/backend-next/job'
import { noopLogger, type Logger } from '@onething/backend-next/logging'
import { PERMISSION_SETTINGS, PERMISSION_SETTINGS_ID, PermissionDesk, type PermissionSettings } from '@onething/backend-next/permission'
import { Picker } from '@onething/backend-next/pick'
import { DetachedCalls, Processes, callHandleSource, callProgram, type DetachedCall } from '@onething/backend-next/process'
import { MODEL_SETTINGS, MODEL_SETTINGS_ID, ModelCalls, ModelThinking, ProviderRegistry, modelsRoutes, type ModelSettings } from '@onething/backend-next/provider-call'
import { ExecutorRegistry, SESSION_TEXT_FILES, Sessions, localExecutor, sessionProgram, sessionRoutes } from '@onething/backend-next/session'
import { sessionContract } from '@onething/contract/session'
import { settingsContract } from '@onething/contract/settings'
import { modelsContract } from '@onething/contract/models'
import { inboxContract } from '@onething/contract/inbox'
import { jobContract } from '@onething/contract/job'
import { credentialsContract } from '@onething/contract/credentials'
import { extensionsContract } from '@onething/contract/extensions'
import { taskContract } from '@onething/contract/task'
import { spacesContract } from '@onething/contract/spaces'
import { Settings, settingsRoutes } from '@onething/backend-next/settings'
import { SignalBus } from '@onething/backend-next/signal'
import { Spaces, spaceRoutes } from '@onething/backend-next/space'
import { Storage } from '@onething/backend-next/storage'
import { TaskTable, taskRoutes } from '@onething/backend-next/task'
import { CORE_TOOLS, ShellCommands, THREAD_TOOLS, TOOLKIT_TEXT_FILES, ToolOutputs, Toolkit, outputHandleSource } from '@onething/backend-next/toolkit'
import { backendRoutes } from './backend-routes.js'

export interface AssembleOptions {
  readonly storeRoot: string
  readonly extensions: readonly LoadableExtension[]
  readonly defaults: { readonly providerId: string; readonly modelId: string }
  readonly profile?: readonly string[]
  readonly clock?: Clock
  readonly log?: Logger
  readonly http?: { readonly host?: string; readonly port?: number; readonly token?: string } | false
  readonly launchedBy?: string
  readonly onShutdownRequested?: () => void
  readonly textsRoot?: string
  readonly ownProcessFile?: (extensionId: string) => string | null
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
    readonly spaces: Spaces,
    readonly sessions: Sessions,
    readonly inbox: Inbox,
    readonly jobs: JobRunner,
    readonly settings: Settings,
    readonly credentials: CredentialsPools,
    readonly logins: CredentialsLogin,
    readonly balances: CredentialsBalance,
    readonly processes: Processes,
    readonly calls: DetachedCalls,
    readonly tasks: TaskTable,
    readonly http: HttpServer,
    readonly clock: Clock,
    readonly log: Logger,
    readonly startedAt: number,
  ) {}

  own(dispose: () => Promise<void> | void): void {
    if (this.disposed) { void dispose(); return }
    this.disposers.push(dispose)
  }

  address(): HttpServerAddress | null {
    return this.http.listening()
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
  const signals = new SignalBus()
  const host = new ExtensionHost({ clock, log, capabilities: options.profile ?? [], signals, store: storage, textsRoot: options.textsRoot, ownProcessFile: options.ownProcessFile })
  host.load(options.extensions, 'builtin')
  const settings = await Settings.open(storage, { clock, log: log.child('settings'), signals })
  settings.register(PERMISSION_SETTINGS_ID, PERMISSION_SETTINGS)
  settings.register(MODEL_SETTINGS_ID, MODEL_SETTINGS)
  for (const extension of options.extensions) {
    if (extension.manifest.settings !== undefined) settings.register(extension.manifest.id, extension.manifest.settings)
  }
  const credentials = new CredentialsPools({ storage, signals, clock, log: log.child('credentials') })
  const logins = new CredentialsLogin({ pools: credentials, signals, clock, log: log.child('credentials-login') })
  const balances = new CredentialsBalance({ pools: credentials, clock, log: log.child('credentials-balance') })
  const providerHooks = createProviderHooks(log.child('provider-hooks'))
  const providers = new ProviderRegistry({ enabled: (spaceId, providerId) => providerHooks.enabled(spaceId, providerId) })
  const models = new ModelCalls({ providers, stages: host, signals, clock, log: log.child('models') })
  const thinking = new ModelThinking({
    providers, log: log.child('thinking'),
    settings: { get: (spaceId) => (settings.isSpaceOpen(spaceId) ? settings.get<ModelSettings>(MODEL_SETTINGS_ID, spaceId) : null), patch: (spaceId, patch) => settings.patch(MODEL_SETTINGS_ID, patch, spaceId) },
  })
  const permissions = new PermissionDesk({
    clock, log: log.child('permission'), autoAllowEffects: ['fs_read', 'session_write', 'net_fetch'],
    machine: { home: os.homedir(), platform: process.platform, storePath: options.storeRoot },
    settings: { get: () => settings.get<PermissionSettings>(PERMISSION_SETTINGS_ID), patch: (patch) => settings.patch(PERMISSION_SETTINGS_ID, patch) },
  })
  const processes = new Processes({ clock, log: log.child('process'), groupsFile: storage.pathOf('run', 'process-groups.json') })
  processes.reapLeftoverGroups()
  const calls = new DetachedCalls({ clock, log: log.child('calls') })
  const coreTexts = await loadTexts({ dir: defaultTextsRoot(), names: [...TOOLKIT_TEXT_FILES, ...SESSION_TEXT_FILES, ...CHANNEL_TEXT_FILES], files: nodeFileAccess, log: log.child('texts'), onChanged: () => { sessions.invalidate() } })
  const outputs = new ToolOutputs({ sessionsDir: storage.pathOf('sessions'), clock, log: log.child('tool-outputs') })
  const commands = new ShellCommands({ dir: storage.pathOf('run', 'bin'), log: log.child('commands') })
  const toolkit = new Toolkit({
    coreTools: CORE_TOOLS, threadTools: THREAD_TOOLS, texts: coreTexts, stages: host, permissions, log: log.child('toolkit'), clock, signals,
    outputs, processGroups: { track: (pgid) => processes.trackGroup(pgid) }, calls, commands,
  })
  const executors = new ExecutorRegistry([localExecutor])
  const picker = new Picker({ log: log.child('pick') })
  const spaces = await Spaces.open(storage, { clock, log: log.child('space') })
  spaces.registerContent({ name: 'settings', open: (spaceId) => settings.openSpace(spaceId), copy: (from, to) => settings.copySpace(from, to), remove: (spaceId) => settings.closeSpace(spaceId) })
  spaces.registerContent({
    name: 'credentials', open: (spaceId) => credentials.openSpace(spaceId), copy: (from, to) => credentials.copySpace(from, to),
    remove: async (spaceId) => {
      logins.closeSpace(spaceId)
      await credentials.closeSpace(spaceId)
    },
  })
  const extensionScopes = new ExtensionSpaceScopes({ log: log.child('extension-spaces') })
  spaces.registerContent({ name: 'extensions', open: (spaceId) => extensionScopes.openSpace(spaceId), remove: (spaceId) => extensionScopes.closeSpace(spaceId) })
  const channels = new Channels()
  const handleSources = createHandleSources([outputHandleSource(), callHandleSource(calls), channelHandleSource(channels, coreTexts)])
  handleSources.registerNamer(channelNames(channels, coreTexts))
  const sessions = await Sessions.open(storage, {
    spaces,
    stages: host, texts: coreTexts, models, toolkit, permissions, executors, signals, calls, outputs, handleSources, defaults: options.defaults, thinking: (spaceId, providerId, modelId) => thinking.levelFor(spaceId, providerId, modelId),
    extensionsRevision: () => host.list().map((e) => `${e.id}:${e.status}`).join(','), log: log.child('session'), clock,
    defaultYolo: () => settings.get<PermissionSettings>(PERMISSION_SETTINGS_ID).defaultYolo,
  })
  spaces.registerContent({ name: 'sessions', remove: (spaceId) => sessions.deleteSpace(spaceId) })
  await spaces.start()
  const inbox = await Inbox.open(storage, { clock, log: log.child('inbox') })
  const jobs = await JobRunner.open({ storage, sessions, spaces, inbox, models, defaults: options.defaults, clock, log: log.child('job') })
  spaces.registerContent({ name: 'jobs', remove: (spaceId) => jobs.deleteSpace(spaceId) })
  const tasks = new TaskTable()
  tasks.register(sessionProgram(sessions))
  tasks.register(callProgram(calls, (sessionId) => sessions.spaceOf(sessionId)))
  tasks.register(workflowProgram(jobs))
  const startedAt = now()
  const http = new HttpServer({ storage, sessions, signals, jobs, log: log.child('http'), now, ...(options.http === false ? {} : options.http ?? {}) })
  host.bindCollections({
    backend: { pid: process.pid, storeRoot: storage.root, launchedBy: options.launchedBy ?? null },
    spaces: extensionScopes, providers, providerHooks, credentials, balances, logins, http, storage, settings, tools: toolkit, commands, models, signals, sessions, processes, inbox, pick: picker, permissions, handles: handleSources, channels,
    jobs: {
      start: (workflow, input, startOptions) => jobs.commands.start(workflow, input, startOptions),
      get: async (jobId) => (await jobs.get(jobId)).job,
      onAppended: (listener) => jobs.onAppended(listener),
    },
    ledger: { read: (sessionId, options) => sessions.readLedger(sessionId, options), append: (sessionId, record) => sessions.appendRecord(sessionId, record) },
  })
  const backend = new Backend(storage, host, providers, signals, models, permissions, toolkit, executors, spaces, sessions, inbox, jobs, settings, credentials, logins, balances, processes, calls, tasks, http, clock, log, startedAt)
  backend.own(sessions.onAppended(({ sessionId, record }) => {
    if (record.type === 'session/deleted') void calls.forgetSession(sessionId).then(() => outputs.removeSession(sessionId))
  }))
  const progress = new ChannelProgressWatch({
    channels, clock, log: log.child('channel'), seatOf: (sessionId) => sessions.channelOf(sessionId),
    rowsOf: async (seat) => (await tasks.list()).filter((row) => {
      const at = row.sessionId === null ? null : sessions.channelOf(row.sessionId)
      return at?.id === seat.id && at.peer.id === seat.peer.id
    }),
  })
  backend.own(sessions.onAppended(({ sessionId, inherited }) => { if (inherited !== true) progress.noted(sessionId) }))
  backend.own(() => progress.dispose())
  backend.own(calls.onChanged((sessionId) => { sessions.invalidate(sessionId) }))
  backend.own(calls.onFinished((finished) => { void wakeFor(sessions, finished, log) }))
  backend.own(settings.onChange(MODEL_SETTINGS_ID, () => { sessions.invalidate() }))
  backend.own(() => outputs.dispose())
  backend.own(() => commands.dispose())
  backend.own(() => coreTexts.dispose())
  backend.own(() => settings.close())
  backend.own(() => credentials.close())
  backend.own(() => logins.dispose())
  backend.own(() => spaces.close())
  backend.own(() => sessions.close())
  backend.own(() => inbox.close())
  backend.own(() => jobs.dispose())
  backend.own(() => calls.dispose())
  backend.own(() => processes.dispose())
  backend.own(() => host.dispose())
  http.mount(spaceRoutes(spaces), [spacesContract])
  http.mount(sessionRoutes(sessions, picker), [sessionContract])
  http.mount(settingsRoutes(settings, spaces), [settingsContract])
  http.mount(modelsRoutes(providers, thinking, spaces, balances), [modelsContract])
  http.mount(inboxRoutes(inbox), [inboxContract])
  http.mount(jobRoutes(jobs, spaces), [jobContract])
  http.mount(credentialsRoutes(credentials, logins, balances, spaces), [credentialsContract])
  http.mount(extensionRoutes(host), [extensionsContract])
  http.mount(taskRoutes(tasks), [taskContract])
  http.mount(backendRoutes(backend, options.onShutdownRequested), [backendContract])
  await host.activateAll()
  await jobs.recoverAll()
  void outputs.sweep()
  if (options.http !== false) {
    await http.listen()
    backend.own(() => http.close())
  }
  return backend
}

async function wakeFor(sessions: Sessions, finished: readonly DetachedCall[], log: Logger): Promise<void> {
  const groups = new Map<string, DetachedCall[]>()
  for (const call of finished) {
    const key = `${call.sessionId}\u0000${call.branchId}`
    groups.set(key, [...(groups.get(key) ?? []), call])
  }
  for (const group of groups.values()) {
    const first = group[0]
    const latest = group[group.length - 1]
    try {
      const session = await sessions.open(first.sessionId)
      await session.wake(group.map((call) => ({ number: call.number, label: call.label, ending: call.end?.summary ?? null })), latest.branchId)
    } catch (err) {
      log.warn('session was not woken after detached calls ended', { sessionId: first.sessionId, numbers: group.map((call) => call.number), err })
    }
  }
}
