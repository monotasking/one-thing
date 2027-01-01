import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ExtensionSettingsSpec, ExtensionStorageKind } from '@onething/contract/extension-manifest'
import type { SessionCard, SessionContract, SessionStatus } from '@onething/contract/session'
import {
  NOTICE_ATTACHMENT_MAX_BYTES,
  type ExtRecord, type NoticeAttachment, type NoticeFrom, type NoticeKind, type PermissionDecision, type SealedSessionRecord, type SessionChannel, type SessionChannelPeer, type SessionOrigin,
} from '@onething/contract/session-records'
import type { FoldedAssistantMessage, FoldedMessage, FoldedSession } from '@onething/contract/session-fold'
import type { InboxEventMissed, InboxEventReceived, SealedInboxRecord } from '@onething/contract/inbox-records'
import type { JobState } from '@onething/contract/job-fold'
import type { SealedJobRecord, Workflow } from '@onething/contract/job-records'
import type { ModelChoice, ModelMessage, RequestParams, SessionTask, ToolSpec } from '@onething/contract/stages'
import type { Usage } from '@onething/contract/session-records'
import type { Inline } from '@onething/contract/shapes'
import { STAGES, type AnswerOptions, type AnswerStage, type RegisterOptions, type Stage, type TransformStage } from '@onething/contract/stages'
import type { CredentialFault, CredentialsStatus } from '@onething/contract/credentials'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import type { SettingsScope } from '@onething/contract/settings'
import type { Clock } from '@onething/backend-next/clock'
import type { ApiKeyEntry, BalanceSource, OAuthFlow, ProviderEntry } from '@onething/backend-next/credentials'
import type { Logger } from '@onething/backend-next/logging'
import type { ApiKeySource, ModelInfo, Provider, ProviderToolCall } from '@onething/backend-next/provider'
import type { ExtensionStorageSpace, Sealed, StorageGate } from '@onething/backend-next/storage'
import { currentToolCall, outsideToolCall, type RegisteredCommand, type Tool, type ToolSelection, type ToolSet } from '@onething/backend-next/toolkit'
import type { Channel, ChannelRegistrations } from '@onething/backend-next/channel'
import type { HandleNamer, HandleSource, HandleSources } from '@onething/backend-next/handle'
import type { ChildHandle, ProcessRow, PtyHandle, PtyOptions, SpawnOptions, WorkerHandle, RunOptions, RunOutcome } from '@onething/backend-next/process'
import type { PickHit, PickOptions, ReadingPack } from '@onething/backend-next/pick'
import { canRead, type PermissionTable } from '@onething/backend-next/permission'
import type { CommandInput, CommandOutput, Contract } from '@onething/contract/contract-define'
import type { Hono } from 'hono'
import type { FileAccess } from './extension-files.js'
import type { ExtensionTexts, WatchedTexts } from './extension-texts.js'
import type { ExtensionExports, LaunchedExtension, LaunchRequest, AnswerFn, ObserveFn, TransformFn } from './extension-host.js'
import type { OneShotInput, OneShotResult } from './extension-oneshot.js'
import type { Signed, SignedAnswer, SignedObserve, SignedTransform } from './extension-roster.js'
import type { SessionSetting } from './extension-setting.js'
import type { ProviderHooks, ProviderOptions, ProviderWatcher } from './extension-provider-hooks.js'
import { KeyFailoverProvider, type KeyAttempt, type KeyFailoverSource } from './extension-key-failover.js'
import type { SpaceSubscription, SpaceVisit } from './extension-spaces.js'

export interface ExtensionStagesApi {
  transform<S extends TransformStage>(stage: S, ...given: readonly [TransformFn<S>] | readonly [RegisterOptions, TransformFn<S>]): () => void
  observe<S extends Stage>(stage: S, ...given: readonly [ObserveFn<S>] | readonly [RegisterOptions, ObserveFn<S>]): () => void
  answer<S extends AnswerStage>(stage: S, ...given: readonly [AnswerFn<S>] | readonly [AnswerOptions<S>, AnswerFn<S>]): () => void
}

export interface ProviderAddressChoice {
  readonly baseUrl: string | null
}

export interface KeyedProvider {
  readonly providerId: string
  readonly name?: string
  readonly envVar?: string | readonly string[]
  readonly ownBaseUrl?: true
  readonly create: (apiKey: string, address: ProviderAddressChoice) => Provider
}

export interface ProviderInSpace {
  readonly provider: Provider
  readonly name: string
  readonly enabled: boolean
  readonly baseUrlOverridable: boolean
}

export interface ProviderRegistration {
  register(provider: Provider): () => void
  registerWithApiKey(input: KeyedProvider & { readonly balance?: BalanceSource }): Promise<() => void>
  registerWithOAuth(input: { readonly providerId: string; readonly flow: OAuthFlow; readonly create: (access: ApiKeySource) => Provider }): () => void
  inSpace(spaceId: string): readonly ProviderInSpace[]
  watch(watcher: ProviderWatcher): () => void
  useOptions(options: ProviderOptions): () => void
  optionsChanged(spaceId: string | null): void
  onOptionsChange(listener: (spaceId: string | null) => void): () => void
}

export interface SpaceProviderRegistration {
  register(provider: Provider): () => void
  registerWithApiKey(input: KeyedProvider & { readonly balance?: BalanceSource }): Promise<() => void>
}

export interface ProviderPresentation {
  readonly name: string
  readonly family: string
  readonly settings: string | null
  readonly baseUrlOverridable: boolean
}

export interface ProviderCollection {
  register(spaceId: string, provider: Provider, origin: string, presentation: ProviderPresentation): () => void
  info(spaceId: string, providerId: string, modelId: string): ModelInfo | null
  originOf(spaceId: string, providerId: string): string | null
  list(spaceId: string, options: { readonly includeDisabled: true }): readonly Provider[]
  presentationOf(spaceId: string, providerId: string): ProviderPresentation | null
  enabled(spaceId: string, providerId: string): boolean
}

export interface CredentialsCollection {
  forProvider(spaceId: string, providerId: string): Promise<readonly ProviderEntry[]>
  ranked(spaceId: string, providerId: string): Promise<readonly ProviderEntry[]>
  noteFailure(spaceId: string, id: string, fault: CredentialFault): Promise<void>
  noteSuccess(spaceId: string, id: string): Promise<void>
  onChange(spaceId: string, providerId: string, listener: () => void): () => void
  status(spaceId: string): Promise<CredentialsStatus>
  secret(owner: `ext:${string}`, name: string): Promise<string | null>
  setSecret(owner: `ext:${string}`, name: string, value: string): Promise<unknown>
  deleteSecret(owner: `ext:${string}`, name: string): Promise<boolean>
  secretsStatus(): Promise<CredentialsStatus>
}

export interface BalanceCollection {
  register(providerId: string, source: BalanceSource, spaceId?: string): () => void
}

export interface OAuthLoginCollection {
  registerFlow(providerId: string, flow: OAuthFlow): () => void
  accessFor(spaceId: string, providerId: string, flow: OAuthFlow, credentialId?: string): ApiKeySource
}

export interface ExtensionCredentialsApi {
  forProvider(providerId: string): Promise<readonly ApiKeyEntry[]>
  forCapability(providerId: string): Promise<readonly ApiKeyEntry[]>
  onChange(providerId: string, listener: () => void | Promise<void>): () => void
  status(): Promise<CredentialsStatus>
}

export interface ExtensionSpace {
  readonly spaceId: string
  readonly settings: SpaceSettingsApi
  readonly credentials: ExtensionCredentialsApi
  readonly storage: ExtensionStorageSpace
  readonly providers: SpaceProviderRegistration
  onDispose(dispose: () => void | Promise<void>): void
}

export interface SpaceScopesCollection {
  each(owner: string, visit: SpaceVisit): SpaceSubscription
  storageGate(spaceId: string, pinned: boolean): StorageGate
}

export type ExtensionStorageApi = ExtensionStorageSpace & { in(spaceId: string): ExtensionStorageSpace }

export interface ExtensionSecretsApi {
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
  delete(name: string): Promise<boolean>
  status(): Promise<CredentialsStatus>
}

export interface CompletionRequest {
  readonly providerId: string
  readonly modelId: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly purpose: string
  readonly params?: RequestParams
  readonly tools?: readonly ToolSpec[]
  readonly onText?: (type: 'text' | 'thinking', text: string) => void
  readonly signal?: AbortSignal
}

export interface Completion {
  readonly text: string
  readonly toolCalls: readonly ProviderToolCall[]
  readonly usage: Usage
  readonly finish: 'stop' | 'tool_calls' | 'length' | 'error'
}

export interface ModelCompletions {
  complete(input: CompletionRequest, ctx: { readonly sessionId: string; readonly spaceId: string; readonly runId: null; readonly providerId: string; readonly signal: AbortSignal; readonly log: Logger }): Promise<Completion>
}

type SessionCreateInput = CommandInput<SessionContract, 'create'>

export interface SessionCardsFilter {
  readonly channel?: { readonly id: string; readonly peerId?: string }
  readonly spaceId?: string
}

export type ExtensionSessionCreateInput = SessionCreateInput & { readonly fork?: SessionForkPoint; readonly channel?: { readonly id?: string; readonly peer: SessionChannelPeer } }

type SessionSendAttachments = CommandInput<SessionContract, 'send'>['attachments']

type SessionSendResult = CommandOutput<SessionContract, 'send'> | { readonly messageId: string; readonly held: true }

export interface SessionRecordAppended {
  readonly sessionId: string
  readonly record: SealedSessionRecord
  readonly inherited?: true
}

export interface SessionForkPoint {
  readonly sessionId: string
  readonly runId: string
  readonly callId: string
}

export interface NoticeFacts {
  readonly kind: NoticeKind
  readonly from: Omit<NoticeFrom, 'title'>
  readonly text: string
  readonly attachments?: readonly NoticeAttachment[]
}

export interface ExtensionNotice {
  readonly kind?: 'status' | 'file'
  readonly text: string
  readonly attachments?: readonly { readonly path: string; readonly name?: string; readonly mime?: string }[]
}

export interface SessionFacts {
  invalidate(sessionId?: string): void
  registerSetting<Value>(setting: SessionSetting<Value>): () => void
  fold(sessionId: string): Promise<FoldedSession>
  messagesOnBranch(sessionId: string, branchId?: string): Promise<readonly FoldedMessage[]>
  task(sessionId: string): Promise<SessionTask>
  countTokens(sessionId: string, messages: readonly ModelMessage[], model?: ModelChoice): Promise<number>
  rename(sessionId: string, title: string, by: `ext:${string}`): Promise<void>
  stop(sessionId: string, by: `ext:${string}`): Promise<boolean>
  create(input: SessionCreateInput & { readonly fork?: SessionForkPoint; readonly channel?: SessionChannel; readonly origin?: SessionOrigin }): Promise<{ readonly id: string }>
  textOf(sessionId: string, content: Inline): Promise<string>
  send(sessionId: string, input: { readonly text: string; readonly clipAs?: string; readonly attachments?: SessionSendAttachments; readonly source: `ext:${string}` | `session:${string}`; readonly origin?: SessionOrigin }): Promise<SessionSendResult>
  relay(from: string, sessionId: string, input: { readonly text: string; readonly clipAs?: string; readonly attachments?: SessionSendAttachments; readonly source: `ext:${string}` | `session:${string}`; readonly origin?: SessionOrigin }): Promise<SessionSendResult>
  /** 跑一轮**不带会话**的 loop：不建会话、不落账本、不落 blob。 */
  runOneShot(input: OneShotInput): Promise<OneShotResult>
  postNotice(to: { readonly sessionId: string }, notice: NoticeFacts): Promise<void>
  respondPermission(sessionId: string, requestId: string, decision: PermissionDecision, by: `ext:${string}`): Promise<boolean>
  status(sessionId: string): Promise<SessionStatus>
  children(sessionId: string): Promise<readonly SessionCard[]>
  cards(filter?: SessionCardsFilter): Promise<readonly SessionCard[]>
  spaceOf(sessionId: string): string
  onAppended(listener: (info: SessionRecordAppended) => void): () => void
}

export interface ProcessSupervision {
  trackGroup(pgid: number): () => void
  spawn(owner: string, command: string, args: readonly string[], options?: SpawnOptions): ChildHandle
  worker(owner: string, file: string, data?: unknown): WorkerHandle
  pty(owner: string, file: string, args: readonly string[], options: PtyOptions): Promise<PtyHandle>
  run(owner: string, command: string, args: readonly string[], options?: RunOptions): Promise<RunOutcome>
  list(owner?: string): ProcessRow[]
  disposeOwner(owner: string): Promise<void>
}

export interface ExtensionProcessApi {
  spawn(command: string, args: readonly string[], options?: SpawnOptions): ChildHandle
  worker(file: string, data?: unknown): WorkerHandle
  pty(file: string, args: readonly string[], options: PtyOptions): Promise<PtyHandle>
  run(command: string, args: readonly string[], options?: RunOptions): Promise<RunOutcome>
  list(): ProcessRow[]
}

export interface SignalEmitter {
  emit(name: string, payload: unknown): void
}

export interface HttpMountPoint {
  mount(routes: Hono, contracts?: readonly Contract[]): void
}

export interface ToolRegistrations {
  register(tool: Tool, origin: string, texts: ExtensionTexts | null): () => void
  registerSet(set: ToolSet, origin: string): () => void
  resolve(selection: readonly string[]): ToolSelection
}

export interface CommandRegistrations {
  register(command: RegisteredCommand): () => void
}

export interface LedgerAccess {
  read(sessionId: string, options?: { readonly after?: number }): Promise<readonly SealedSessionRecord[]>
  append(sessionId: string, record: ExtRecord): Promise<number>
}

export interface ExtensionModelsApi {
  complete(input: { readonly sessionId?: string; readonly spaceId?: string; readonly providerId?: string; readonly modelId?: string; readonly system?: string; readonly messages: readonly ModelMessage[]; readonly purpose: string; readonly params?: RequestParams; readonly tools?: CompletionRequest['tools']; readonly onText?: CompletionRequest['onText']; readonly signal?: AbortSignal }): Promise<Completion>
  info(providerId: string, modelId: string, where: ModelWhere): ModelInfo | null
  usable(where: ModelWhere): Promise<readonly UsableModel[]>
}

export interface UsableModel {
  readonly providerId: string
  readonly providerName: string
  readonly info: ModelInfo
}

export type ModelWhere = { readonly sessionId: string } | { readonly spaceId: string }

export interface ExtensionSessionsApi {
  get(sessionId: string): Promise<FoldedSession>
  invalidate(sessionId?: string): void
  registerSetting<Value>(setting: SessionSetting<Value>): () => void
  messagesOnBranch(sessionId: string, branchId?: string): Promise<readonly FoldedMessage[]>
  task(sessionId: string): Promise<SessionTask>
  countTokens(sessionId: string, messages: readonly ModelMessage[], model?: ModelChoice): Promise<number>
  rename(sessionId: string, title: string): Promise<void>
  stop(sessionId: string): Promise<boolean>
  create(input: ExtensionSessionCreateInput): Promise<{ readonly id: string }>
  textOf(sessionId: string, content: Inline): Promise<string>
  send(sessionId: string, text: string, options?: { readonly attachments?: SessionSendAttachments; readonly from?: string; readonly clipAs?: string }): Promise<SessionSendResult>
  /** 跑一轮**不带会话**的 loop：不建会话、不落账本、不落 blob。 */
  runOneShot(input: OneShotInput): Promise<OneShotResult>
  notify(sessionId: string, notice: ExtensionNotice): Promise<void>
  respondPermission(sessionId: string, requestId: string, decision: PermissionDecision): Promise<boolean>
  status(sessionId: string): Promise<SessionStatus>
  children(sessionId: string): Promise<readonly SessionCard[]>
  list(filter?: SessionCardsFilter): Promise<readonly SessionCard[]>
  spaceOf(sessionId: string): string
  observe(listener: (info: SessionRecordAppended) => void | Promise<void>): () => void
}

export interface SettingsSections {
  register(id: string, spec: ExtensionSettingsSpec): () => void
  scopeOf(id: string): SettingsScope
  get<T extends Record<string, unknown>>(id: string, spaceId?: string): T
  patch(id: string, patch: Record<string, unknown>, spaceId?: string): Promise<unknown>
  onChange(id: string, listener: (value: Record<string, unknown>, keys: readonly string[], spaceId: string | null) => void): () => void
}

export interface SpaceSettingsApi {
  get<T extends Record<string, unknown>>(): T
  patch(patch: Record<string, unknown>): Promise<void>
  onChange(listener: (value: Record<string, unknown>, keys: readonly string[]) => void): () => void
}

export interface ExtensionSettingsApi {
  get<T extends Record<string, unknown>>(): T
  patch(patch: Record<string, unknown>): Promise<void>
  onChange(listener: (value: Record<string, unknown>, keys: readonly string[], spaceId: string | null) => void): () => void
  in(spaceId: string): SpaceSettingsApi
}

export interface InboxCollection {
  receive(source: string, kind: string, payload: unknown, options?: { readonly dedupeKey?: string }): Promise<Sealed<InboxEventReceived>>
  missed(source: string, kind: string, dueAt: number, payload?: unknown): Promise<Sealed<InboxEventMissed>>
  read(options?: { readonly after?: number }): Promise<readonly SealedInboxRecord[]>
  onAppended(listener: (record: SealedInboxRecord) => void): () => void
}

export interface InboxSource {
  readonly source: string
  receive(kind: string, payload: unknown, options?: { readonly dedupeKey?: string }): Promise<Sealed<InboxEventReceived>>
  missed(kind: string, dueAt: number, payload?: unknown): Promise<Sealed<InboxEventMissed>>
}

export interface ExtensionInboxApi {
  registerSource(): InboxSource
  observe(listener: (record: SealedInboxRecord) => void | Promise<void>): () => void
  read(options?: { readonly after?: number }): Promise<readonly SealedInboxRecord[]>
}

export interface JobRecordAppended {
  readonly jobId: string
  readonly record: SealedJobRecord
}

export interface JobCollection {
  start(workflow: Workflow, input: unknown, options: { readonly by: `ext:${string}`; readonly spaceId: string; readonly title?: string; readonly dedupeKey?: string }): Promise<JobState>
  get(jobId: string): Promise<JobState>
  onAppended(listener: (info: JobRecordAppended) => void): () => void
}

export interface ExtensionJobsApi {
  start(workflow: Workflow, input: unknown, options: { readonly spaceId: string; readonly title?: string; readonly dedupeKey?: string }): Promise<JobState>
  get(jobId: string): Promise<JobState>
  observe(listener: (info: JobRecordAppended) => void | Promise<void>): () => void
}

export interface BackendFacts {
  readonly pid: number
  readonly storeRoot: string
  readonly launchedBy: string | null
}

export interface PermissionTables {
  tableFor(workdir: string | null): Promise<PermissionTable>
  openForReading(dir: string): () => void
}

export interface SensitiveAreas {
  covers(realPath: string): boolean
}

export interface ExtensionPermissionsApi {
  sensitiveAreas(): Promise<SensitiveAreas>
  openStorageForReading(kind: ExtensionStorageKind): () => void
  openForReading(dir: string): () => void
}

export interface PickCollection {
  registerReadingPack(pack: ReadingPack, origin: string): () => void
  match(query: string, texts: readonly string[], options?: PickOptions): PickHit[]
}

export interface ExtensionPickApi {
  registerReadingPack(pack: ReadingPack): () => void
  match(query: string, texts: readonly string[], options?: PickOptions): readonly PickHit[]
}

export interface StorageSpaces {
  extensionSpace(extensionId: string, kinds: readonly ExtensionStorageKind[]): ExtensionStorageSpace
  extensionSpaceIn(spaceId: string, extensionId: string, kinds: readonly ExtensionStorageKind[], gate: StorageGate): ExtensionStorageSpace
}

export interface ExtensionCollections {
  readonly backend: BackendFacts
  readonly spaces: SpaceScopesCollection
  readonly providers: ProviderCollection
  readonly providerHooks: ProviderHooks
  readonly credentials: CredentialsCollection
  readonly balances: BalanceCollection
  readonly logins: OAuthLoginCollection
  readonly http: HttpMountPoint
  readonly storage: StorageSpaces
  readonly settings: SettingsSections
  readonly ledger: LedgerAccess
  readonly tools: ToolRegistrations
  readonly commands: CommandRegistrations
  readonly models: ModelCompletions
  readonly sessions: SessionFacts
  readonly signals: SignalEmitter
  readonly processes: ProcessSupervision
  readonly inbox: InboxCollection
  readonly jobs: JobCollection
  readonly pick: PickCollection
  readonly permissions: PermissionTables
  readonly handles: HandleSources
  readonly channels: ChannelRegistrations
}

export interface ExtensionApi {
  readonly id: string
  readonly log: Logger
  readonly backend: BackendFacts
  readonly stages: ExtensionStagesApi
  readonly spaces: { each(visit: (space: ExtensionSpace) => void | Promise<void>): Promise<() => void> }
  readonly providers: ProviderRegistration
  readonly credentials: { in(spaceId: string): ExtensionCredentialsApi }
  readonly secrets: ExtensionSecretsApi
  readonly http: HttpMountPoint
  readonly clock: Clock
  readonly files: FileAccess
  readonly texts: WatchedTexts
  readonly storage: ExtensionStorageApi
  readonly settings: ExtensionSettingsApi
  readonly ledger: LedgerAccess
  readonly tools: { register(tool: Tool): () => void; registerSet(set: ToolSet): () => void; resolve(selection: readonly string[]): ToolSelection }
  readonly commands: CommandRegistrations
  readonly handles: { registerSource(source: HandleSource): () => void; registerNamer(namer: HandleNamer): () => void }
  readonly channels: { register(channel: Channel): () => void }
  readonly models: ExtensionModelsApi
  readonly sessions: ExtensionSessionsApi
  readonly signals: SignalEmitter
  readonly process: ExtensionProcessApi
  readonly inbox: ExtensionInboxApi
  readonly jobs: ExtensionJobsApi
  readonly pick: ExtensionPickApi
  readonly permissions: ExtensionPermissionsApi
  readonly extensions: { has(id: string): boolean; use<T extends ExtensionExports>(id: string): T; launch(input: LaunchRequest): Promise<LaunchedExtension>; secretsOf(id: string): ExtensionSecretsApi }
  onDispose(fn: () => void | Promise<void>): void
}

export interface ExtensionApiWiring {
  readonly id: string
  readonly name: string
  readonly family: string | undefined
  readonly log: Logger
  readonly clock: Clock
  readonly files: FileAccess
  readonly texts: WatchedTexts
  readonly storageKinds: readonly ExtensionStorageKind[]
  readonly settingsDeclared: boolean
  readonly channels: readonly string[]
  readonly registerTransform: (stage: Stage, signed: SignedTransform) => () => void
  readonly registerObserve: (stage: Stage, signed: SignedObserve) => () => void
  readonly registerAnswer: (stage: AnswerStage, signed: SignedAnswer) => () => void
  readonly isActive: (id: string) => boolean
  readonly exportsOf: (id: string) => ExtensionExports
  readonly noteChanged: (sessionId: string | undefined) => void
  readonly launch: (input: LaunchRequest) => Promise<LaunchedExtension>
  readonly onDispose: (fn: () => void | Promise<void>) => void
  readonly guardRoutes: (routes: Hono) => Hono
  readonly collections: () => ExtensionCollections
}

function signedBy<Fn, Options extends RegisterOptions>(given: readonly [Fn] | readonly [Options, Fn]): Signed<Fn, Options | Record<never, never>> {
  const [options, fn] = given.length === 1 ? [{}, given[0]] : given
  return { fn, options }
}

export class ExtensionApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtensionApiError'
  }
}

export function createExtensionApi(wiring: ExtensionApiWiring): ExtensionApi {
  const origin = `ext:${wiring.id}`
  const credentialsIn = (spaceId: string): ExtensionCredentialsApi => ({
    forProvider: async (providerId) => {
      const collections = wiring.collections()
      requireProviderOwner(wiring.id, collections.providers, spaceId, providerId)
      return apiKeyEntriesOf(await collections.credentials.forProvider(spaceId, providerId))
    },
    forCapability: async (providerId) => {
      return apiKeyEntriesOf(await wiring.collections().credentials.forProvider(spaceId, providerId))
    },
    onChange: (providerId, listener) => {
      const collections = wiring.collections()
      requireProviderOwner(wiring.id, collections.providers, spaceId, providerId)
      const off = collections.credentials.onChange(spaceId, providerId, () => {
        const warn = (err: unknown): void => { wiring.log.warn('credentials onChange failed', { spaceId, providerId, err }) }
        try {
          const result: unknown = listener()
          if (result instanceof Promise) result.catch(warn)
        } catch (err) {
          warn(err)
        }
      })
      wiring.onDispose(off)
      return off
    },
    status: () => wiring.collections().credentials.status(spaceId),
  })
  const providersIn = (spaceId: string, onDispose: (dispose: () => void) => void): SpaceProviderRegistration => ({
    register: (provider) => {
      const unregister = registerIn(wiring, spaceId, provider, presentationOf(wiring, provider.id))
      onDispose(unregister)
      return unregister
    },
    registerWithApiKey: async ({ balance, ...keyed }) => {
      const offBalance = balance === undefined ? () => {} : wiring.collections().balances.register(keyed.providerId, balance, spaceId)
      onDispose(offBalance)
      try {
        const off = await registerKeyedProvider(wiring, spaceId, keyed, onDispose)
        return () => {
          offBalance()
          off()
        }
      } catch (err) {
        offBalance()
        throw err
      }
    },
  })
  const storageIn = (spaceId: string, pinned: boolean): ExtensionStorageSpace => {
    const collections = wiring.collections()
    return collections.storage.extensionSpaceIn(spaceId, wiring.id, wiring.storageKinds, collections.spaces.storageGate(spaceId, pinned))
  }
  const spaceApiOf = (spaceId: string, onDispose: (dispose: () => void | Promise<void>) => void): ExtensionSpace => {
    const credentials = credentialsIn(spaceId)
    return {
      spaceId,
      storage: storageIn(spaceId, true),
      get settings(): SpaceSettingsApi {
        const inSpace = settingsApiOf(wiring).in(spaceId)
        return { get: inSpace.get, patch: inSpace.patch, onChange: (listener) => { const off = inSpace.onChange(listener); onDispose(off); return off } }
      },
      credentials: {
        forProvider: credentials.forProvider,
        forCapability: credentials.forCapability,
        onChange: (providerId, listener) => { const off = credentials.onChange(providerId, listener); onDispose(off); return off },
        status: credentials.status,
      },
      providers: providersIn(spaceId, onDispose),
      onDispose,
    }
  }
  const eachSpace = (visit: SpaceVisit): SpaceSubscription => {
    const subscription = wiring.collections().spaces.each(wiring.id, visit)
    wiring.onDispose(() => subscription.off())
    return subscription
  }
  return {
    id: wiring.id,
    log: wiring.log,
    stages: {
      transform: (stage, ...given) => {
        if (!STAGES[stage].modes.includes('transform')) throw new ExtensionApiError(`阶段 ${stage} 只能 ${STAGES[stage].modes.join(' / ')},不能 transform`)
        return wiring.registerTransform(stage, signedBy(given) as SignedTransform)
      },
      observe: (stage, ...given) => {
        if (STAGES[stage].modes.includes('answer')) throw new ExtensionApiError(`阶段 ${stage} 只能 answer,不能 observe`)
        return wiring.registerObserve(stage, signedBy(given) as SignedObserve)
      },
      answer: (stage, ...given) => {
        if (!STAGES[stage].modes.includes('answer')) throw new ExtensionApiError(`阶段 ${stage} 不能 answer`)
        return wiring.registerAnswer(stage, signedBy(given) as SignedAnswer)
      },
    },
    spaces: {
      each: async (visit) => {
        const subscription = eachSpace((spaceId, onDispose) => visit(spaceApiOf(spaceId, onDispose)))
        const off = (): void => { void subscription.off() }
        try {
          await subscription.settled
        } catch (err) {
          off()
          throw err
        }
        return off
      },
    },
    providers: {
      register: (provider) => {
        const subscription = eachSpace((spaceId, onDispose) => { providersIn(spaceId, onDispose).register(provider) })
        return () => { void subscription.off() }
      },
      registerWithApiKey: async ({ balance, ...keyed }) => {
        const offBalance = balance === undefined ? () => {} : wiring.collections().balances.register(keyed.providerId, balance)
        wiring.onDispose(offBalance)
        const subscription = eachSpace(async (spaceId, onDispose) => { await registerKeyedProvider(wiring, spaceId, keyed, onDispose) })
        const off = (): void => {
          offBalance()
          void subscription.off()
        }
        try {
          await subscription.settled
        } catch (err) {
          off()
          throw err
        }
        return off
      },
      registerWithOAuth: (input) => {
        const collections = wiring.collections()
        const offFlow = collections.logins.registerFlow(input.providerId, input.flow)
        wiring.onDispose(offFlow)
        const subscription = registerOrUndo(() => eachSpace((spaceId, onDispose) => {
          const create = (credentialId?: string): Provider => {
            const provider = input.create(collections.logins.accessFor(spaceId, input.providerId, input.flow, credentialId))
            if (provider.id !== input.providerId) throw new ExtensionApiError(`registerWithOAuth:create 造出来的服务商 id 是 ${provider.id},登记的却是 ${input.providerId}`)
            return provider
          }
          const fallback = create()
          const accounts = new Map<string, Provider>()
          const attempts = async (): Promise<KeyAttempt[]> => {
            const signedIn = (await collections.credentials.ranked(spaceId, input.providerId)).filter((entry) => entry.kind === 'oauth')
            pruneTo(accounts, signedIn.map((entry) => entry.id))
            if (signedIn.length === 0) return [{ credentialId: null, provider: fallback }]
            return signedIn.map((entry) => ({ credentialId: entry.id, provider: cached(accounts, entry.id, () => create(entry.id)) }))
          }
          const login: SignInState = { signedIn: false }
          const failover = new KeyFailoverProvider(fallback, failoverSource(wiring, spaceId, input.providerId, attempts), wiring.log, () => (login.signedIn ? 'configured' : 'missing'))
          onDispose(registerIn(wiring, spaceId, failover, presentationOf(wiring, input.providerId)))
          relistOnSignIn(wiring, spaceId, failover, login, onDispose)
        }), offFlow)
        return () => {
          void subscription.off()
          offFlow()
        }
      },
      inSpace: (spaceId) => {
        const providers = wiring.collections().providers
        return providers.list(spaceId, { includeDisabled: true }).map((provider) => {
          const presentation = providers.presentationOf(spaceId, provider.id)
          return { provider, name: presentation?.name ?? provider.id, enabled: providers.enabled(spaceId, provider.id), baseUrlOverridable: presentation?.baseUrlOverridable === true }
        })
      },
      watch: (watcher) => {
        const off = wiring.collections().providerHooks.watch(watcher)
        wiring.onDispose(off)
        return off
      },
      useOptions: (options) => {
        const off = wiring.collections().providerHooks.useOptions(options)
        wiring.onDispose(off)
        return off
      },
      optionsChanged: (spaceId) => {
        wiring.collections().providerHooks.optionsChanged(spaceId)
      },
      onOptionsChange: (listener) => {
        const off = wiring.collections().providerHooks.onOptionsChange(listener)
        wiring.onDispose(off)
        return off
      },
    },
    credentials: {
      in: credentialsIn,
    },
    secrets: secretsFor(wiring, wiring.id),
    http: {
      mount: (routes, contracts) => wiring.collections().http.mount(wiring.guardRoutes(routes), contracts),
    },
    clock: wiring.clock,
    files: wiring.files,
    texts: wiring.texts,
    get storage() { return Object.assign(wiring.collections().storage.extensionSpace(wiring.id, wiring.storageKinds), { in: (spaceId: string) => storageIn(spaceId, false) }) },
    get settings(): ExtensionSettingsApi {
      return settingsApiOf(wiring)
    },
    ledger: {
      read: (sessionId, options) => wiring.collections().ledger.read(sessionId, options),
      append: async (sessionId, record) => {
        if (!record.type.startsWith(`ext/${wiring.id}/`)) throw new ExtensionApiError(`扩展 ${wiring.id} 只能写自己的记录类型 ext/${wiring.id}/<名字>,不能写 ${record.type}`)
        return wiring.collections().ledger.append(sessionId, record)
      },
    },
    models: {
      complete: async (input) => {
        const collections = wiring.collections()
        const task = input.sessionId === undefined ? null : await collections.sessions.task(input.sessionId)
        const providerId = input.providerId ?? task?.settings.providerId
        const modelId = input.modelId ?? task?.settings.modelId
        if (providerId === undefined || modelId === undefined) throw new ExtensionApiError(`扩展 ${wiring.id} 调辅助模型要给 providerId 与 modelId,或给 sessionId 用那个会话的`)
        const spaceId = completionSpaceOf(wiring.id, input.sessionId, input.spaceId, task?.identity.spaceId)
        const signal = input.signal ?? new AbortController().signal
        return collections.models.complete(
          { providerId, modelId, system: input.system ?? '', messages: input.messages, purpose: input.purpose, ...(input.params === undefined ? {} : { params: input.params }), ...(input.tools === undefined ? {} : { tools: input.tools }), ...(input.onText === undefined ? {} : { onText: input.onText }), signal },
          { sessionId: input.sessionId ?? '', spaceId, runId: null, providerId, signal, log: wiring.log },
        )
      },
      info: (providerId, modelId, where) => {
        const collections = wiring.collections()
        return collections.providers.info(spaceOfModels(collections, where), providerId, modelId)
      },
      usable: async (where) => {
        const collections = wiring.collections()
        const spaceId = spaceOfModels(collections, where)
        return collections.providers.list(spaceId, { includeDisabled: true }).flatMap((provider) => {
          if (!collections.providers.enabled(spaceId, provider.id) || provider.configuration() === 'missing') return []
          const providerName = collections.providers.presentationOf(spaceId, provider.id)?.name ?? provider.id
          return provider.models().map((info) => ({ providerId: provider.id, providerName, info }))
        })
      },
    },
    sessions: {
      get: (sessionId) => wiring.collections().sessions.fold(sessionId),
      messagesOnBranch: (sessionId, branchId) => wiring.collections().sessions.messagesOnBranch(sessionId, branchId),
      task: (sessionId) => wiring.collections().sessions.task(sessionId),
      invalidate: (sessionId) => {
        wiring.noteChanged(sessionId)
        wiring.collections().sessions.invalidate(sessionId)
      },
      registerSetting: (setting) => {
        const off = wiring.collections().sessions.registerSetting(setting)
        wiring.onDispose(off)
        return off
      },
      countTokens: (sessionId, messages, model) => wiring.collections().sessions.countTokens(sessionId, messages, model),
      rename: (sessionId, title) => wiring.collections().sessions.rename(sessionId, title, `ext:${wiring.id}`),
      stop: (sessionId) => wiring.collections().sessions.stop(sessionId, `ext:${wiring.id}`),
      create: async ({ channel, ...input }) => {
        const call = currentToolCall()
        const created = { ...input, ...(channel === undefined ? {} : { channel: declaredChannel(wiring, channel) }), ...(call === null ? {} : { origin: call.origin }) }
        return { id: (await wiring.collections().sessions.create(created)).id }
      },
      send: (sessionId, text, options) => {
        const call = currentToolCall()
        const { sessions } = wiring.collections()
        const from = options?.from ?? call?.sessionId
        const input = {
          text,
          ...(options?.attachments === undefined ? {} : { attachments: options.attachments }),
          ...(options?.clipAs === undefined ? {} : { clipAs: options.clipAs }),
          source: options?.from === undefined ? `ext:${wiring.id}` as const : `session:${options.from}` as const,
          ...(call === null ? {} : { origin: call.origin }),
        }
        return from === undefined ? sessions.send(sessionId, input) : sessions.relay(from, sessionId, input)
      },
      textOf: (sessionId, content) => wiring.collections().sessions.textOf(sessionId, content),
      runOneShot: ({ origin: _claimed, ...input }) => {
        const call = currentToolCall()
        return wiring.collections().sessions.runOneShot({
          ...input,
          source: input.source ?? `ext:${wiring.id}`,
          ...(call === null ? {} : { origin: call.origin }),
        })
      },
      notify: async (sessionId, notice) => {
        const call = currentToolCall()
        await wiring.collections().sessions.postNotice({ sessionId }, {
          kind: notice.kind ?? 'status',
          from: { sessionId: call?.sessionId ?? sessionId, runId: call?.runId ?? null, by: `ext:${wiring.id}` },
          text: notice.text,
          ...(notice.attachments === undefined ? {} : { attachments: await noticeAttachmentsOf(wiring.id, notice.attachments) }),
        })
      },
      respondPermission: async (sessionId, requestId, decision) => {
        const sessions = wiring.collections().sessions
        await requireChannelOrigin(wiring, sessions, sessionId, requestId)
        return sessions.respondPermission(sessionId, requestId, decision, `ext:${wiring.id}`)
      },
      status: (sessionId) => wiring.collections().sessions.status(sessionId),
      children: (sessionId) => wiring.collections().sessions.children(sessionId),
      list: (filter) => wiring.collections().sessions.cards(filter),
      spaceOf: (sessionId) => wiring.collections().sessions.spaceOf(sessionId),
      observe: (listener) => {
        const off = wiring.collections().sessions.onAppended((info) => {
          if (info.inherited === true) return
          const warn = (err: unknown): void => { wiring.log.warn('session observe failed', { sessionId: info.sessionId, type: info.record.type, err }) }
          try {
            const result: unknown = outsideToolCall(() => listener({ sessionId: info.sessionId, record: info.record }))
            if (result instanceof Promise) result.catch(warn)
          } catch (err) {
            warn(err)
          }
        })
        wiring.onDispose(off)
        return off
      },
    },
    process: {
      spawn: (command, args, options) => {
        const processes = wiring.collections().processes
        reapOnDispose(wiring, processes)
        return processes.spawn(`ext:${wiring.id}`, command, args, options)
      },
      worker: (file, data) => {
        const processes = wiring.collections().processes
        reapOnDispose(wiring, processes)
        return processes.worker(`ext:${wiring.id}`, file, data)
      },
      pty: (file, args, options) => {
        const processes = wiring.collections().processes
        reapOnDispose(wiring, processes)
        return processes.pty(`ext:${wiring.id}`, file, args, options)
      },
      run: (command, args, options) => {
        const processes = wiring.collections().processes
        reapOnDispose(wiring, processes)
        return processes.run(`ext:${wiring.id}`, command, args, options)
      },
      list: () => wiring.collections().processes.list(`ext:${wiring.id}`),
    },
    inbox: {
      registerSource: () => {
        const source = `ext:${wiring.id}`
        const registration = { open: true }
        wiring.onDispose(() => { registration.open = false })
        const inbox = (): InboxCollection => {
          if (!registration.open) throw new ExtensionApiError(`扩展 ${wiring.id} 已停用,事件源 ${source} 不再收件`)
          return wiring.collections().inbox
        }
        return {
          source,
          receive: async (kind, payload, options) => inbox().receive(source, kind, payload, options),
          missed: async (kind, dueAt, payload) => inbox().missed(source, kind, dueAt, payload),
        }
      },
      observe: (listener) => {
        const off = wiring.collections().inbox.onAppended((record) => {
          const warn = (err: unknown): void => { wiring.log.warn('inbox observe failed', { type: record.type, seq: record.seq, err }) }
          try {
            const result: unknown = outsideToolCall(() => listener(record))
            if (result instanceof Promise) result.catch(warn)
          } catch (err) {
            warn(err)
          }
        })
        wiring.onDispose(off)
        return off
      },
      read: (options) => wiring.collections().inbox.read(options),
    },
    jobs: {
      start: (workflow, input, options) => wiring.collections().jobs.start(workflow, input, {
        by: `ext:${wiring.id}`, spaceId: options.spaceId, ...(options.title === undefined ? {} : { title: options.title }), ...(options.dedupeKey === undefined ? {} : { dedupeKey: options.dedupeKey }),
      }),
      get: (jobId) => wiring.collections().jobs.get(jobId),
      observe: (listener) => {
        const off = wiring.collections().jobs.onAppended((info) => {
          const warn = (err: unknown): void => { wiring.log.warn('job observe failed', { jobId: info.jobId, type: info.record.type, err }) }
          try {
            const result: unknown = outsideToolCall(() => listener(info))
            if (result instanceof Promise) result.catch(warn)
          } catch (err) {
            warn(err)
          }
        })
        wiring.onDispose(off)
        return off
      },
    },
    signals: {
      emit: (name, payload) => {
        if (!name.startsWith(`${wiring.id}.`)) throw new ExtensionApiError(`扩展 ${wiring.id} 只能发自己契约里的信号 ${wiring.id}.<名字>,不能发 ${name}`)
        wiring.collections().signals.emit(name, payload)
      },
    },
    tools: {
      register: (tool) => {
        const collections = wiring.collections()
        const unregister = collections.tools.register(tool, `ext:${wiring.id}`, wiring.texts)
        wiring.onDispose(unregister)
        collections.sessions.invalidate()
        return () => {
          unregister()
          collections.sessions.invalidate()
        }
      },
      registerSet: (set) => {
        const collections = wiring.collections()
        const unregister = collections.tools.registerSet(set, `ext:${wiring.id}`)
        wiring.onDispose(unregister)
        collections.sessions.invalidate()
        return () => {
          unregister()
          collections.sessions.invalidate()
        }
      },
      resolve: (selection) => wiring.collections().tools.resolve(selection),
    },
    commands: {
      register: (command) => {
        const unregister = wiring.collections().commands.register(command)
        wiring.onDispose(unregister)
        return unregister
      },
    },
    handles: {
      registerSource: (source) => {
        const unregister = wiring.collections().handles.register(source)
        wiring.onDispose(unregister)
        return unregister
      },
      registerNamer: (namer) => {
        const collections = wiring.collections()
        const unregister = collections.handles.registerNamer(namer)
        wiring.onDispose(unregister)
        collections.sessions.invalidate()
        return () => {
          unregister()
          collections.sessions.invalidate()
        }
      },
    },
    channels: {
      register: (channel) => {
        if (!wiring.channels.includes(channel.id)) throw new ExtensionApiError(`扩展 ${wiring.id} 的清单没有声明渠道 ${channel.id},不能登记它`)
        const collections = wiring.collections()
        const unregister = collections.channels.register(channel)
        wiring.onDispose(unregister)
        collections.sessions.invalidate()
        return () => {
          unregister()
          collections.sessions.invalidate()
        }
      },
    },
    pick: {
      registerReadingPack: (pack) => {
        const unregister = wiring.collections().pick.registerReadingPack(pack, origin)
        wiring.onDispose(unregister)
        return unregister
      },
      match: (query, texts, options) => wiring.collections().pick.match(query, texts, options),
    },
    get backend(): BackendFacts {
      return wiring.collections().backend
    },
    permissions: {
      sensitiveAreas: async () => {
        const table = await wiring.collections().permissions.tableFor(null)
        return { covers: (realPath) => !canRead(table, realPath) }
      },
      openStorageForReading: (kind) => {
        const collections = wiring.collections()
        const close = collections.permissions.openForReading(collections.storage.extensionSpace(wiring.id, wiring.storageKinds).dir(kind))
        wiring.onDispose(close)
        return close
      },
      openForReading: (dir) => {
        const close = wiring.collections().permissions.openForReading(dir)
        wiring.onDispose(close)
        return close
      },
    },
    extensions: {
      has: wiring.isActive,
      launch: wiring.launch,
      secretsOf: (id) => secretsFor(wiring, id),
      use: <T extends ExtensionExports>(id: string) => wiring.exportsOf(id) as T,
    },
    onDispose: wiring.onDispose,
  }
}

function declaredChannel(wiring: ExtensionApiWiring, channel: { readonly id?: string; readonly peer: SessionChannelPeer }): SessionChannel {
  if (wiring.channels.length === 0) throw new ExtensionApiError(`扩展 ${wiring.id} 的清单没有声明 channels,不能建渠道会话`)
  if (channel.id === undefined && wiring.channels.length > 1) throw new ExtensionApiError(`扩展 ${wiring.id} 声明了 ${wiring.channels.length} 个渠道(${wiring.channels.join(', ')}),建渠道会话要给 channel.id`)
  const id = channel.id ?? wiring.channels[0]
  if (!wiring.channels.includes(id)) throw new ExtensionApiError(`扩展 ${wiring.id} 没有声明渠道 ${id}(声明了:${wiring.channels.join(', ')}),不能建它的会话`)
  return { id, peer: channel.peer }
}

async function requireChannelOrigin(wiring: ExtensionApiWiring, sessions: SessionFacts, sessionId: string, requestId: string): Promise<void> {
  const folded = await sessions.fold(sessionId)
  const permission = folded.permissions.find((p) => p.requestId === requestId)
  if (permission === undefined) throw new ExtensionApiError(`会话 ${sessionId} 里没有权限请求 ${requestId}`)
  const run = folded.messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant' && m.id === permission.runId)
  const candidates = [...new Set([sessionId, folded.meta.parentSessionId, run?.origin.sessionId].filter((id): id is string => id !== undefined))]
  for (const id of candidates) {
    const channel = id === sessionId ? folded.meta.channel : (await sessions.fold(id).catch(() => null))?.meta.channel
    if (channel !== undefined && wiring.channels.includes(channel.id)) return
  }
  throw new ExtensionApiError(`扩展 ${wiring.id} 不能答权限请求 ${requestId}:会话 ${sessionId}、它的父会话与这一轮的来源会话都不是渠道 ${wiring.channels.join(', ')} 的会话,只有声明了那个渠道的扩展能经渠道答`)
}

async function noticeAttachmentsOf(extensionId: string, attachments: NonNullable<ExtensionNotice['attachments']>): Promise<NoticeAttachment[]> {
  const out: NoticeAttachment[] = []
  for (const attachment of attachments) {
    if (!path.isAbsolute(attachment.path)) throw new ExtensionApiError(`扩展 ${extensionId} 推的通知附件要是绝对路径:${attachment.path}`)
    const stat = await fs.stat(attachment.path).catch(() => null)
    if (stat === null || !stat.isFile()) throw new ExtensionApiError(`扩展 ${extensionId} 推的通知附件不是存在的普通文件:${attachment.path}`)
    if (stat.size > NOTICE_ATTACHMENT_MAX_BYTES) throw new ExtensionApiError(`扩展 ${extensionId} 推的通知附件超过 ${NOTICE_ATTACHMENT_MAX_BYTES / 1024 / 1024}MB:${attachment.path}`)
    out.push({ path: attachment.path, name: attachment.name ?? path.basename(attachment.path), mime: attachment.mime ?? 'application/octet-stream', bytes: stat.size })
  }
  return out
}

function apiKeyEntriesOf(entries: readonly ProviderEntry[]): ApiKeyEntry[] {
  return entries.filter((entry): entry is ApiKeyEntry => entry.kind === 'apiKey')
}

function cached<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  const existing = map.get(key)
  if (existing !== undefined) return existing
  const made = make()
  map.set(key, made)
  return made
}

function pruneTo<K, V>(map: Map<K, V>, keep: readonly K[]): void {
  const wanted = new Set(keep)
  for (const key of [...map.keys()]) if (!wanted.has(key)) map.delete(key)
}

function failoverSource(wiring: ExtensionApiWiring, spaceId: string, providerId: string, attempts: () => Promise<KeyAttempt[]>): KeyFailoverSource {
  const credentials = wiring.collections().credentials
  const quietly = async (what: 'failure' | 'success', write: () => Promise<void>): Promise<void> => {
    try {
      await write()
    } catch (err) {
      wiring.log.warn('provider key health not recorded', { spaceId, providerId, what, err })
    }
  }
  return {
    attempts,
    failed: (id, fault) => quietly('failure', () => credentials.noteFailure(spaceId, id, fault)),
    succeeded: (id) => quietly('success', () => credentials.noteSuccess(spaceId, id)),
  }
}

function registerOrUndo<T>(register: () => T, undo: () => void): T {
  try {
    return register()
  } catch (err) {
    undo()
    throw err
  }
}

function requireProviderOwner(extensionId: string, providers: ProviderCollection, spaceId: string, providerId: string): void {
  const origin = providers.originOf(spaceId, providerId)
  if (origin !== `ext:${extensionId}`) throw new ExtensionApiError(`扩展 ${extensionId} 在空间 ${spaceId} 里没有登记服务商 ${providerId}(登记者:${origin ?? '没有'}),不能读它的凭证`)
}

function secretsFor(wiring: ExtensionApiWiring, id: string): ExtensionSecretsApi {
  const owner = `ext:${id}` as const
  return {
    get: (name) => wiring.collections().credentials.secret(owner, name),
    set: async (name, value) => { await wiring.collections().credentials.setSecret(owner, name, value) },
    delete: (name) => wiring.collections().credentials.deleteSecret(owner, name),
    status: () => wiring.collections().credentials.secretsStatus(),
  }
}

function settingsApiOf(wiring: ExtensionApiWiring): ExtensionSettingsApi {
  if (!wiring.settingsDeclared) throw new ExtensionApiError(`扩展 ${wiring.id} 的清单没有声明 settings,不能读写设置`)
  const sections = wiring.collections().settings
  const requireGlobal = (): void => {
    if (sections.scopeOf(wiring.id) === 'space') throw new ExtensionApiError(`扩展 ${wiring.id} 的设置按空间分(scope space),读写要指明空间:api.settings.in(spaceId),spaceId 从阶段上下文 ctx.spaceId 或工具上下文里拿`)
  }
  const listen = (listener: (value: Record<string, unknown>, keys: readonly string[], spaceId: string | null) => void): (() => void) => {
    const off = sections.onChange(wiring.id, listener)
    wiring.onDispose(off)
    return off
  }
  return {
    get: <T extends Record<string, unknown>>() => {
      requireGlobal()
      return sections.get<T>(wiring.id)
    },
    patch: async (patch) => {
      requireGlobal()
      await sections.patch(wiring.id, patch)
    },
    onChange: listen,
    in: (spaceId) => ({
      get: <T extends Record<string, unknown>>() => sections.get<T>(wiring.id, spaceId),
      patch: async (patch) => { await sections.patch(wiring.id, patch, spaceId) },
      onChange: (listener) => listen((value, keys, changed) => { if (changed === null || changed === spaceId) listener(value, keys) }),
    }),
  }
}

function presentationOf(wiring: ExtensionApiWiring, providerId: string, name?: string, baseUrlOverridable = false): ProviderPresentation {
  return { name: name ?? wiring.name, family: wiring.family ?? providerId, settings: wiring.settingsDeclared ? wiring.id : null, baseUrlOverridable }
}

function registerIn(wiring: ExtensionApiWiring, spaceId: string, provider: Provider, presentation: ProviderPresentation): () => void {
  const collections = wiring.collections()
  const unregister = collections.providers.register(spaceId, provider, `ext:${wiring.id}`, presentation)
  collections.providerHooks.announce(spaceId, provider, 'registered')
  return unregister
}

interface SignInState {
  signedIn: boolean
}

function relistOnSignIn(wiring: ExtensionApiWiring, spaceId: string, provider: Provider, login: SignInState, onDispose: (dispose: () => void) => void): void {
  const providerId = provider.id
  const collections = wiring.collections()
  const signedIn = (): Promise<string> => collections.credentials.forProvider(spaceId, providerId)
    .then((entries) => entries.filter((entry) => entry.kind === 'oauth' && entry.token !== null).map((entry) => entry.id).join('\n'))
    .catch((err: unknown) => {
      wiring.log.warn('provider sign-in check failed', { spaceId, providerId, err })
      return ''
    })
  const noted = async (): Promise<string> => {
    const accounts = await signedIn()
    login.signedIn = accounts !== '' || await locked(collections, spaceId)
    return accounts
  }
  const seen = { accounts: noted() }
  onDispose(collections.credentials.onChange(spaceId, providerId, () => {
    const before = seen.accounts
    seen.accounts = noted()
    void Promise.all([before, seen.accounts]).then(([was, now]) => {
      if (was !== now) collections.providerHooks.announce(spaceId, provider, 'signed-in')
    })
  }))
}

async function locked(collections: ExtensionCollections, spaceId: string): Promise<boolean> {
  return (await collections.credentials.status(spaceId)).state === 'locked'
}

async function registerKeyedProvider(wiring: ExtensionApiWiring, spaceId: string, input: KeyedProvider, onDispose: (dispose: () => void) => void): Promise<() => void> {
  const collections = wiring.collections()
  const envNames = spaceId === DEFAULT_SPACE_ID ? [input.envVar ?? []].flat() : []
  const envKey = (): string => envNames.map((name) => process.env[name]?.trim() ?? '').find((key) => key.length > 0) ?? ''
  const instances = new Map<string, Provider>()
  const instanceFor = (apiKey: string): Provider => cached(instances, apiKey, () => {
    const provider = input.create(apiKey, { baseUrl: input.ownBaseUrl === true ? null : collections.providerHooks.baseUrl(spaceId, input.providerId) })
    if (provider.id !== input.providerId) throw new ExtensionApiError(`registerWithApiKey:create 造出来的服务商 id 是 ${provider.id},登记的却是 ${input.providerId}`)
    return provider
  })
  const attempts = async (): Promise<KeyAttempt[]> => {
    const keys = apiKeyEntriesOf(await collections.credentials.ranked(spaceId, input.providerId))
    pruneTo(instances, [...keys.map((entry) => entry.secret), envKey()])
    if (keys.length === 0) return [{ credentialId: null, provider: instanceFor(envKey()) }]
    return keys.map((entry) => ({ credentialId: entry.id, provider: instanceFor(entry.secret) }))
  }
  const source = failoverSource(wiring, spaceId, input.providerId, attempts)
  const current: { signature: string | null; provider: Provider | null; unregister: () => void } = { signature: null, provider: null, unregister: () => {} }
  const bind = async (): Promise<void> => {
    const keys = apiKeyEntriesOf(await collections.credentials.forProvider(spaceId, input.providerId)).map((entry) => entry.secret)
    const unknown = keys.length === 0 && await locked(collections, spaceId)
    const signature = keys.length === 0 ? `env\n${unknown}\n${envKey()}` : keys.join('\n')
    if (signature === current.signature) return
    const template = instanceFor(keys[0] ?? envKey())
    const configuration = unknown || keys.length > 0 || envKey() !== '' || input.ownBaseUrl === true ? 'configured' : template.keyMissing() ? 'missing' : 'optional'
    const failover = new KeyFailoverProvider(template, source, wiring.log, () => configuration)
    current.unregister()
    current.unregister = registerIn(wiring, spaceId, failover, presentationOf(wiring, input.providerId, input.name, input.ownBaseUrl !== true))
    current.signature = signature
    current.provider = failover
  }
  await bind()
  const remove = (): void => {
    const { provider } = current
    current.unregister()
    if (provider !== null) collections.providerHooks.announce(spaceId, provider, 'removed')
    current.provider = null
  }
  onDispose(remove)
  const offChange = collections.credentials.onChange(spaceId, input.providerId, () => {
    bind().catch((err: unknown) => { wiring.log.warn('provider api key refresh failed', { spaceId, providerId: input.providerId, err }) })
  })
  onDispose(offChange)
  const offBaseUrl = input.ownBaseUrl === true ? () => {} : collections.providerHooks.onBaseUrlChange(spaceId, input.providerId, () => {
    instances.clear()
    current.signature = null
    bind().catch((err: unknown) => { wiring.log.warn('provider base url switch failed', { spaceId, providerId: input.providerId, err }) })
  })
  onDispose(offBaseUrl)
  return () => {
    offChange()
    offBaseUrl()
    remove()
  }
}

function completionSpaceOf(extensionId: string, sessionId: string | undefined, requested: string | undefined, sessionSpaceId: string | undefined): string {
  if (sessionSpaceId === undefined) {
    if (requested === undefined) throw new ExtensionApiError(`扩展 ${extensionId} 不在会话里调辅助模型(没给 sessionId)要给 spaceId,模型请求按空间算`)
    return requested
  }
  if (requested !== undefined && requested !== sessionSpaceId) throw new ExtensionApiError(`扩展 ${extensionId} 给的 spaceId ${requested} 与会话 ${sessionId ?? ''} 所在的空间 ${sessionSpaceId} 不同`)
  return sessionSpaceId
}

const reapers = new WeakSet<ExtensionApiWiring>()

function reapOnDispose(wiring: ExtensionApiWiring, processes: ProcessSupervision): void {
  if (reapers.has(wiring)) return
  reapers.add(wiring)
  wiring.onDispose(() => processes.disposeOwner(`ext:${wiring.id}`))
}

function spaceOfModels(collections: ExtensionCollections, where: ModelWhere): string {
  return 'spaceId' in where ? where.spaceId : collections.sessions.spaceOf(where.sessionId)
}
