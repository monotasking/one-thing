import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import type { EnvironmentSources, RequestPreview, SessionBlob, SessionBudget, SessionStatus, ToolCatalogItem } from '@onething/contract/session'
import { isRef, type Attachment, type Inline, type Ref } from '@onething/contract/shapes'
import { emptyFold, fold as foldRecord, type FoldedAssistantMessage, type FoldedMessage, type FoldedSession } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type ExtRecord, type RunOutcome, type SealedSessionRecord, type SessionOrigin } from '@onething/contract/session-records'
import { appendable, type BackgroundCommandFact, type ModelMessage, type TurnOverride, type TurnSetup, type SessionEnvironment } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { ExtensionHost, ExtensionTexts } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { PermissionDesk, PermissionReply, PermissionRequest } from '@onething/backend-next/permission'
import type { InFlightPart, ModelCalls } from '@onething/backend-next/provider-call'
import type { SignalBus } from '@onething/backend-next/signal'
import type { ToolOutputs, Toolkit } from '@onething/backend-next/toolkit'
import { resolveAttachments, resolveIoOf } from './session-attachment-resolve.js'
import { attachmentInputsOf, prepareAttachments, rejectUnsupportedByModel, SESSION_FILES_DIR, type AttachmentInput } from './session-attachments.js'
import { changedBlocks } from './session-context-update.js'
import { SessionEnvironmentState, type ThinkingOf } from './session-environment.js'
import type { ExecutorRegistry } from './session-executors.js'
import type { SessionIndex } from './session-index.js'
import type { SessionAppended, SessionLedger } from './session-ledger.js'
import { composeSystem, landingProblem, landingRejection, lastShownEnvironment, modelHistoryOf } from './session-model-view.js'
import { requestPreviewOf } from './session-request-preview.js'
import { SessionDelivery, type MessageSource, type PostedNotice, type RunPlace, type SendResult, type UserMessageDraft } from './session-delivery.js'
import type { NoticeBoard } from './session-notices.js'
import { SessionRecorder } from './session-recorder.js'
import { SessionRelays } from './session-relays.js'
import { Run, setupTurn, type RunAbortedBy, type RunResult } from './session-run.js'

export const ENVIRONMENT_CHANGED_SIGNAL = 'session.environment-changed'

const INTERRUPTED_RUN_ERROR = { name: 'Interrupted', message: '后端重启时这一轮没有收场' } as const

const INTERRUPTED_TOOL_CALL_TEXT = '后端重启时这次调用没有收场'

type TurnMessage = TurnSetup['userMessage']

export class RunRejectedError extends Error {
  constructor(readonly runId: string, readonly by: string, readonly reason: string) {
    super(`这一轮被 ${by} 拒发:${reason}`)
    this.name = 'RunRejectedError'
  }
}

export interface SessionDeps {
  readonly stages: ExtensionHost
  readonly texts: ExtensionTexts
  readonly models: ModelCalls
  readonly toolkit: Toolkit
  readonly outputs: Pick<ToolOutputs, 'read' | 'removeUnrecordedSession'>
  readonly permissions: PermissionDesk
  readonly executors: ExecutorRegistry
  readonly signals: SignalBus
  readonly index: SessionIndex | null
  readonly defaults: { readonly providerId: string; readonly modelId: string }
  readonly thinking: ThinkingOf
  readonly extensionsRevision: () => string
  readonly log: Logger
  readonly clock: Clock
  readonly notices: NoticeBoard
  readonly background: { facts(sessionId: string): readonly BackgroundCommandFact[] }
}

export interface SendInput {
  readonly text: Inline
  readonly attachments?: readonly AttachmentInput[]
  readonly messageId?: string
  readonly source?: MessageSource
  readonly origin?: SessionOrigin
  readonly runId?: string
  readonly branchId?: string
  readonly override?: Pick<TurnOverride, 'providerId' | 'modelId'>
}

export interface BranchInput {
  readonly fromMessageId: string | null
  readonly title?: string
  readonly branchId?: string
}

export interface RetryResult {
  readonly branchId: string
  readonly messageId: string
  readonly runId: string
}

export interface CompactionInput {
  readonly branchId: string
  readonly throughMessageId: string
  readonly summary: string
  readonly by: `ext:${string}`
  readonly reason: string
  readonly historySeq: number
}

export class Session {
  private state: FoldedSession
  private readonly delivery: SessionDelivery
  private readonly relays: SessionRelays
  private deleting = false
  private finishing: Promise<void> | null = null
  private revision = 0
  private readonly environmentState: SessionEnvironmentState

  private constructor(readonly id: string, private readonly ledger: SessionLedger, state: FoldedSession, private readonly deps: SessionDeps) {
    this.state = state
    this.delivery = new SessionDelivery({
      sessionId: id, ledger, state: () => this.state, isLive: () => this.isLive(),
      begin: (place, opener) => this.startTurn(place, opener, {}), signals: deps.signals, log: deps.log,
    })
    this.relays = new SessionRelays({ sessionId: id, state: () => this.state, board: deps.notices, log: deps.log })
    this.environmentState = new SessionEnvironmentState({
      stages: deps.stages, toolkit: deps.toolkit, thinking: deps.thinking, log: deps.log.child('environment'),
      onChanged: () => deps.signals.emit(ENVIRONMENT_CHANGED_SIGNAL, { sessionId: id }),
    })
  }

  static async open(id: string, ledger: SessionLedger, deps: SessionDeps): Promise<Session> {
    const records = ledger.takeOpenedRecords() ?? await ledger.read()
    const state = records.reduce((acc, record) => foldRecord(acc, record), emptyFold(id))
    return new Session(id, ledger, state, deps)
  }

  onAppended(info: SessionAppended): void {
    this.state = foldRecord(this.state, info.record)
    this.relays.onAppended(info.record)
  }

  postNotice(aboutMessageId: string | undefined, notice: PostedNotice): Promise<void> {
    return this.delivery.setAside(aboutMessageId, notice)
  }

  async endInterruptedRun(): Promise<void> {
    for (const run of streamingAssistantsOf(this.state)) await this.endInterrupted(run)
  }

  private async endInterrupted(run: FoldedAssistantMessage): Promise<void> {
    for (const permission of this.state.permissions) {
      if (permission.runId !== run.id || permission.decision !== null) continue
      await this.ledger.append({ type: 'permission/answered', data: { requestId: permission.requestId, decision: 'deny', by: 'interrupted' } })
    }
    for (const part of run.parts) {
      if (part.kind !== 'tool' || part.status !== 'pending') continue
      await this.ledger.append({ type: 'toolCall/result', data: { runId: run.id, id: part.id, result: { text: INTERRUPTED_TOOL_CALL_TEXT }, ok: false } })
    }
    await this.ledger.append({ type: 'run/end', data: { runId: run.id, outcome: 'failed', error: INTERRUPTED_RUN_ERROR } })
  }

  resumeQueued(): void {
    if (this.isLive()) this.delivery.resumeQueued()
  }

  fold(): FoldedSession {
    return this.state
  }

  environment(): SessionEnvironment {
    return this.environmentState.current({ meta: this.state.meta, ext: this.state.ext, defaults: this.deps.defaults, extensionsRevision: this.deps.extensionsRevision(), sessionRevision: this.revision, tools: this.deps.toolkit.residentIds(), loadedTools: this.state.meta.loadedTools ?? [], yolo: this.yolo(), background: this.deps.background.facts(this.id) })
  }

  environmentSources(): EnvironmentSources {
    const environment = this.environment()
    const by = this.environmentState.sources()
    const { attribution } = composeSystem(environment.systemPrompt, environment.promptSystem, this.deps.toolkit.usage(environment.tools))
    return {
      system: attribution.system.map(({ name, text }) => ({ id: name, text, by: by.get(environment.systemPrompt.mode === 'replace' ? 'systemPrompt' : `promptSystem.${name}`) ?? 'core' })),
      turn: environment.promptTurn.map(({ key }) => ({ key, by: by.get(`promptTurn.${key}`) ?? 'core' })),
    }
  }

  requestPreview(branchId: string = ROOT_BRANCH_ID): RequestPreview {
    this.requireBranch(branchId)
    const environment = this.environment()
    const blocks = changedBlocks(lastShownEnvironment(this.state, branchId), environment.promptTurn)
    return requestPreviewOf(environment, blocks, this.deps.toolkit.surface(environment.tools), this.deps.toolkit.usage(environment.tools))
  }

  tools(): { loadable: boolean; items: readonly ToolCatalogItem[] } {
    return this.deps.toolkit.catalog(this.environment().tools, this.state.meta.loadedTools ?? [])
  }

  async setYolo(yolo: boolean): Promise<{ yolo: boolean }> {
    this.requireLive()
    const projectId = this.state.meta.parentSessionId
    if (projectId !== undefined) throw new ContractError('YOLO_FOLLOWS_PROJECT', `会话 ${this.id} 是项目 ${projectId} 里的线程,没有自己的 YOLO 开关,跟项目走;要切就切项目`)
    if (this.state.meta.yolo !== yolo) await this.ledger.append({ type: 'session/yolo-changed', data: { yolo } })
    return { yolo: this.state.meta.yolo }
  }

  private yolo(): boolean {
    const projectId = this.state.meta.parentSessionId
    if (projectId === undefined) return this.state.meta.yolo
    return this.deps.index?.get(projectId)?.meta.yolo === true
  }

  async loadTools(names: readonly string[]): Promise<{ loadedTools: readonly string[] }> {
    this.requireLive()
    const unique = [...new Set(names)]
    const unknown = unique.filter((name) => this.deps.toolkit.tierOf(name) === null)
    if (unknown.length > 0) throw new ContractError('TOOL_NOT_FOUND', `登记表里没有这些工具或工具集合:${unknown.join(', ')}`)
    const resident = unique.filter((name) => this.deps.toolkit.tierOf(name) === 'resident')
    if (resident.length > 0) throw new ContractError('TOOL_NOT_ON_DEMAND', `这些是常驻工具或只含常驻工具的集合,不用加载:${resident.join(', ')}`)
    await this.ledger.append({ type: 'tools/loaded', data: { names: unique, by: 'user' } })
    return { loadedTools: this.state.meta.loadedTools ?? [] }
  }

  async rename(title: string, by: 'user' | `ext:${string}`): Promise<{ title: string }> {
    this.requireLive()
    const trimmed = title.trim()
    if (trimmed.length === 0) throw new ContractError('TITLE_EMPTY', `会话 ${this.id} 的新标题去掉首尾空白后是空的`)
    if (this.state.meta.title !== trimmed) await this.ledger.append({ type: 'session/renamed', data: { title: trimmed, by } })
    return { title: trimmed }
  }

  async archive(archived: boolean): Promise<{ archived: boolean }> {
    this.requireLive()
    if (this.state.meta.archived !== archived) await this.ledger.append({ type: 'session/archived', data: { archived } })
    return { archived: this.state.meta.archived }
  }

  async pin(pinned: boolean): Promise<{ pinned: boolean }> {
    this.requireLive()
    if (this.state.meta.pinned !== pinned) await this.ledger.append({ type: 'session/pinned', data: { pinned } })
    return { pinned: this.state.meta.pinned }
  }

  stopForDeletion(): Promise<boolean> {
    return this.delivery.exclusively(() => {
      this.requireLive()
      this.requireNoThreads()
      this.deleting = true
      this.delivery.dropQueued()
      return this.abort('user')
    })
  }

  finishDeletion(): Promise<void> {
    this.finishing ??= this.appendDeletion().catch((err: unknown) => {
      this.finishing = null
      throw err
    })
    return this.finishing
  }

  private async appendDeletion(): Promise<void> {
    await this.idle()
    if (!this.state.meta.deleted) await this.ledger.append({ type: 'session/deleted', data: {} })
  }

  async setWorkdir(workdir: string): Promise<{ workdir: string }> {
    this.requireLive()
    const { meta } = this.state
    if (meta.parentSessionId !== undefined) throw new ContractError('WORKDIR_FOLLOWS_PROJECT', `会话 ${this.id} 是项目 ${meta.parentSessionId} 里的线程,工作目录跟项目走,不能单独换`)
    if (meta.kind === 'chat') throw new ContractError('CHAT_WITH_WORKDIR', `会话 ${this.id} 是 chat 会话,不带工作目录;要工作目录就建 coding 会话`)
    this.requireNoThreads()
    await requireWorkdir(workdir)
    return this.delivery.exclusively(async () => {
      this.requireLive()
      if (this.busy()) throw new ContractError('SESSION_RUNNING', `会话 ${this.id} 有轮在跑,不能换工作目录;等它收场或先中止`)
      if (this.state.meta.workdir !== workdir) await this.ledger.append({ type: 'session/workdir-changed', data: { workdir } })
      return { workdir }
    })
  }

  async setModel(providerId: string, modelId: string): Promise<{ providerId: string; modelId: string }> {
    this.requireLive()
    if (this.deps.models.info(this.state.meta.spaceId, providerId, modelId) === null) throw new ContractError('MODEL_NOT_FOUND', `空间 ${this.state.meta.spaceId} 的模型列表里没有 ${providerId}/${modelId}`)
    const { meta } = this.state
    if (meta.providerId !== providerId || meta.modelId !== modelId) await this.ledger.append({ type: 'session/model-changed', data: { providerId, modelId } })
    return { providerId, modelId }
  }

  isLive(): boolean {
    return !this.deleting && !this.state.meta.deleted
  }

  private requireLive(): void {
    if (!this.isLive()) throw new ContractError('SESSION_NOT_FOUND', `会话 ${this.id} 已删除`)
  }

  private requireNoThreads(): void {
    /*
     * **按序号排**,不用索引给的顺序(2026-10-27):那句报错要念成 T1、T2…,
     * 而索引的顺序是「列表怎么排」(按用户最后说话),两件事不该互相借。
     */
    const threads = (this.deps.index?.list() ?? [])
      .filter((row) => row.meta.parentSessionId === this.id && !row.meta.deleted)
      .sort((a, b) => (a.meta.ordinal ?? 0) - (b.meta.ordinal ?? 0))
    if (threads.length === 0) return
    const named = threads.map((row) => `T${row.meta.ordinal ?? '?'}(${row.meta.id})`).join('、')
    throw new ContractError('SESSION_HAS_CHILDREN', `项目 ${this.id} 里还有没删的线程:${named};先删线程`, { threads: threads.map((row) => row.meta.id) })
  }

  invalidate(): void {
    this.revision += 1
    this.environment()
  }

  async branch(input: BranchInput): Promise<{ branchId: string }> {
    this.requireLive()
    this.requireNoChannel('开分支')
    return this.delivery.exclusively(async () => {
      this.requireLive()
      const from = input.fromMessageId === null ? null : this.state.messages.find((m) => m.id === input.fromMessageId && !m.deleted)
      if (from === undefined) throw new ContractError('MESSAGE_NOT_FOUND', `会话 ${this.id} 里没有消息 ${input.fromMessageId},或它已删除`)
      this.requireBranchIdle(from?.branchId ?? ROOT_BRANCH_ID, '开分支')
      return this.appendBranch(from, input)
    })
  }

  private async appendBranch(from: FoldedMessage | null, input: Omit<BranchInput, 'fromMessageId'>): Promise<{ branchId: string }> {
    const branchId = input.branchId ?? randomUUID()
    if (Object.hasOwn(this.state.branches, branchId)) throw new Error(`分支 ${branchId} 在会话 ${this.id} 里已经有了`)
    await this.ledger.append({ type: 'branch/created', data: {
      branchId, parentBranchId: from?.branchId ?? ROOT_BRANCH_ID, fromMessageId: from?.id ?? null,
      ...(input.title === undefined ? {} : { title: input.title }),
    } })
    return { branchId }
  }

  private requireNoChannel(doing: string): void {
    const { channel } = this.state.meta
    if (channel !== undefined) throw new ContractError('CHANNEL_NO_BRANCH', `会话 ${this.id} 接着渠道 ${channel.id},不能${doing}:渠道里只有一条对话`, { channel: channel.id })
  }

  private requireBranchIdle(branchId: string, doing: string): void {
    const place = this.delivery.placeOn(branchId)
    if (place !== null) throw new ContractError('SESSION_RUNNING', `会话 ${this.id} 的分支 ${branchId} 正有一轮 ${place.runId} 在跑,不能从这条分支上的消息${doing};等它收场或先中止`, { branchId, runId: place.runId })
  }

  async send(input: SendInput): Promise<SendResult> {
    const branchId = input.branchId ?? ROOT_BRANCH_ID
    this.requireLive()
    this.requireBranch(branchId)
    const override = input.override ?? {}
    const attachments = await prepareAttachments(input.attachments ?? [], path.join(this.ledger.dir, SESSION_FILES_DIR))
    this.requireModelSees(attachments, override)
    const id = input.messageId ?? randomUUID()
    const message: UserMessageDraft = { id, content: input.text, source: input.source ?? 'user', origin: input.origin ?? { sessionId: this.id, messageId: id } }
    const placed = await this.delivery.startOrJoin(message, branchId, attachments, input.runId)
    return 'start' in placed ? this.startTurn(placed.start, message, override) : placed.joined
  }

  async retry(messageId: string): Promise<RetryResult> {
    this.requireLive()
    this.requireNoChannel('重试')
    const message = this.state.messages.find((m) => m.id === messageId && !m.deleted)
    if (message === undefined) throw new ContractError('MESSAGE_NOT_FOUND', `会话 ${this.id} 里没有消息 ${messageId},或它已删除`)
    if (message.role !== 'user') throw new ContractError('NOT_A_USER_MESSAGE', `消息 ${messageId} 是模型的回答,不是用户消息;重试给它上面那条用户消息`)
    this.requireModelSees(message.attachments, {})
    const place = await this.delivery.exclusively(async () => {
      this.requireLive()
      this.requireBranchIdle(message.branchId, '重试')
      const { branchId } = await this.appendBranch(message, {})
      return this.delivery.occupy(branchId, message.id, { sessionId: this.id, messageId: message.id })
    })
    const started = await this.startTurn(place, message, {})
    return { branchId: place.branchId, messageId: message.id, runId: started.runId }
  }

  async history(branchId: string): Promise<{ readonly messages: ModelMessage[]; readonly seq: number }> {
    this.requireBranch(branchId)
    const fold = this.state
    const environment = this.environment()
    const inputs = attachmentInputsOf(this.deps.models.info(environment.spaceId, environment.providerId, environment.modelId))
    return { messages: await resolveAttachments(modelHistoryOf(fold, branchId, this.deps.texts), resolveIoOf(environment, this.ledger.blobs, inputs, this.deps.texts)), seq: fold.lastSeq }
  }

  compact(input: CompactionInput): Promise<void> {
    return this.delivery.exclusively(async () => {
      this.requireLive()
      this.requireBranch(input.branchId)
      if (this.busy()) throw new ContractError('SESSION_RUNNING', `会话 ${this.id} 有轮在跑,不能压缩;等它收场或先中止`)
      const problem = landingProblem(input.throughMessageId, input.branchId, this.state, null)
      if (problem !== null) throw landingRejection(input.by, problem, landingProblem(input.throughMessageId, input.branchId, await this.foldThrough(input.historySeq), null) === null)
      await this.ledger.append({ type: 'session/compacted', data: { throughMessageId: input.throughMessageId, summary: input.summary, by: input.by, reason: input.reason } })
    })
  }

  private async foldThrough(seq: number): Promise<FoldedSession> {
    return (await this.ledger.read()).filter((record) => record.seq <= seq).reduce((acc, record) => foldRecord(acc, record), emptyFold(this.id))
  }

  private requireModelSees(attachments: readonly Attachment[], override: Pick<TurnOverride, 'providerId' | 'modelId'>): void {
    if (attachments.length === 0) return
    const environment = this.environment()
    const providerId = override.providerId ?? environment.providerId
    const modelId = override.modelId ?? environment.modelId
    rejectUnsupportedByModel(attachments, attachmentInputsOf(this.deps.models.info(this.state.meta.spaceId, providerId, modelId)), `${providerId}/${modelId}`)
  }

  private requireBranch(branchId: string): void {
    if (!Object.hasOwn(this.state.branches, branchId)) throw new ContractError('BRANCH_NOT_FOUND', `会话 ${this.id} 里没有分支 ${branchId}`)
  }

  private async startTurn(place: RunPlace, userMessage: TurnMessage, override: TurnOverride): Promise<SendResult> {
    const { setup, environment, recorder } = await this.openTurn(place, userMessage, override).catch(async (err: unknown) => {
      await this.delivery.finish(place, null)
      throw err
    })
    if (setup.reject !== null) {
      const { by, reason } = setup.reject
      await this.delivery.finish(place, null, async () => { await recorder.runRejected(by.startsWith('ext:') ? (by as `ext:${string}`) : `ext:${by}`, reason) })
      throw new RunRejectedError(place.runId, by, reason)
    }
    const run = new Run({
      setup, environment, recorder, stages: this.deps.stages, texts: this.deps.texts, models: this.deps.models, toolkit: this.deps.toolkit, permissions: this.deps.permissions,
      executors: this.deps.executors, fold: () => this.state, blobs: this.ledger.blobs, log: this.deps.log.child('run'), clock: this.deps.clock,
      origin: place.origin, postFileNotice: (notice) => this.relays.file(place.origin, place.runId, notice), yolo: () => this.yolo(), thinking: this.deps.thinking,
      release: (end, result, read) => this.delivery.finish(place, result, end, read),
    })
    place.run = run
    if (place.abortedBy !== null) run.abort(place.abortedBy)
    void run.start()
    return { messageId: userMessage.id, runId: place.runId, steered: false, queued: false }
  }

  private async openTurn(place: RunPlace, userMessage: TurnMessage, override: TurnOverride): Promise<{ readonly setup: TurnSetup; readonly environment: SessionEnvironment; readonly recorder: SessionRecorder }> {
    const environment = this.environment()
    const recorder = new SessionRecorder(this.ledger, place.runId)
    const baseSetup: TurnSetup = {
      runId: place.runId, sessionId: this.id, branchId: place.branchId,
      userMessage: { id: userMessage.id, content: userMessage.content, source: userMessage.source },
      environment,
      isFirstInSession: this.state.messages.filter((m) => m.role === 'assistant').length === 0,
      override: { ...override }, askPolicy: { wait: 'forever', unanswered: 'ask-again' }, reject: null, promptEphemeral: appendable(),
    }
    const { setup, changes: setupChanges } = await setupTurn({ stages: this.deps.stages, base: baseSetup, log: this.deps.log })
    await recorder.runStart({
      branchId: place.branchId, userMessageId: userMessage.id, origin: place.origin,
      providerId: setup.override.providerId ?? environment.providerId, modelId: setup.override.modelId ?? environment.modelId,
      environmentHash: environment.inputsHash,
      environment: { turn: environment.promptTurn, blocks: [...changedBlocks(lastShownEnvironment(this.state, place.branchId), environment.promptTurn), ...setup.promptEphemeral] },
    })
    for (const change of setupChanges) recorder.stageChanged(change.stage, change.by, change.fields)
    return { setup, environment, recorder }
  }

  abort(by: RunAbortedBy = 'user', branchId?: string): boolean {
    return this.delivery.abort(by, branchId)
  }

  respondPermission(requestId: string, reply: PermissionReply, by: 'user' | `ext:${string}` = 'user'): boolean {
    return this.deps.permissions.respond(this.id, requestId, reply, by)
  }

  pendingPermissions(): readonly PermissionRequest[] {
    return this.deps.permissions.pending(this.id)
  }

  async idle(branchId?: string): Promise<RunResult | null> {
    const result = await this.delivery.idle(branchId)
    await this.relays.settled()
    return result
  }

  busy(): boolean {
    return this.delivery.busy()
  }

  status(): SessionStatus {
    const runningBranches = runningBranchesOf(this.state)
    return { running: runningBranches.length > 0, runningBranches, pendingPermissions: unansweredPermissionsOf(this.state), lastRunOutcome: lastRunOutcomeOf(this.state) }
  }

  inFlight(branchId: string = ROOT_BRANCH_ID): { runId: string; parts: readonly InFlightPart[] } | null {
    const place = this.delivery.placeOn(branchId)
    if (place === null) return null
    return { runId: place.runId, parts: this.deps.models.inFlight(place.runId) }
  }

  records(options: { after?: number } = {}): Promise<SealedSessionRecord[]> {
    return this.ledger.read(options)
  }

  appendMeta(record: Extract<Parameters<SessionLedger['append']>[0], { type: `session/${string}` }>): Promise<number> {
    return this.ledger.append(record)
  }

  appendExt(record: ExtRecord): Promise<number> {
    return this.ledger.append(record)
  }

  toolOutput(callId: string): Promise<string | null> {
    return this.deps.outputs.read(this.id, callId)
  }

  async blob(hash: string): Promise<SessionBlob> {
    const ref = referencedRef(this.state, hash)
    const bytes = ref === null ? null : await this.ledger.blobs.get(hash).catch(() => null)
    if (ref === null || bytes === null) throw new ContractError('BLOB_NOT_FOUND', `会话 ${this.id} 的账本里没有引用过 ${hash}`)
    const mime = ref.mime ?? null
    return mime !== null && mime.startsWith('text/')
      ? { hash, bytes: bytes.length, mime, text: bytes.toString('utf8') }
      : { hash, bytes: bytes.length, mime, base64: bytes.toString('base64') }
  }

  async budget(): Promise<SessionBudget | null> {
    return lastBudgetIn(this.ledger.recent()) ?? lastBudgetIn(await this.records())
  }

  async close(): Promise<void> {
    this.delivery.close()
    await this.idle()
    await this.ledger.close()
  }
}

export async function requireWorkdir(workdir: string): Promise<void> {
  if (!path.isAbsolute(workdir)) throw new ContractError('WORKDIR_NOT_ABSOLUTE', `工作目录 ${workdir} 不是绝对路径;相对路径由客户端按自己的当前目录解析后再发`)
  const isDirectory = await fs.stat(workdir).then((stat) => stat.isDirectory(), () => false)
  if (!isDirectory) throw new ContractError('WORKDIR_NOT_FOUND', `工作目录 ${workdir} 不存在或不是目录`)
}

function lastAssistantByBranchOf(state: FoldedSession): Map<string, FoldedAssistantMessage> {
  const last = new Map<string, FoldedAssistantMessage>()
  for (const message of state.messages) {
    if (message.role === 'assistant') last.set(message.branchId, message)
  }
  return last
}

function streamingAssistantsOf(state: FoldedSession): FoldedAssistantMessage[] {
  return [...lastAssistantByBranchOf(state).values()].filter((message) => message.status === 'streaming')
}

function runningBranchesOf(state: FoldedSession): string[] {
  return streamingAssistantsOf(state).map((message) => message.branchId)
}

function unansweredPermissionsOf(state: FoldedSession): number {
  return state.permissions.filter((permission) => permission.decision === null).length
}

function lastRunOutcomeOf(state: FoldedSession): RunOutcome | null {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]
    if (message.role !== 'assistant') continue
    if (message.status === 'completed' || message.status === 'failed' || message.status === 'aborted') return message.status
  }
  return null
}

function lastBudgetIn(records: readonly SealedSessionRecord[]): SessionBudget | null {
  for (let i = records.length - 1; i >= 0; i--) {
    const recipe = records[i]
    if (recipe.type !== 'request/recipe' || recipe.data.budget === undefined) continue
    const response = records.slice(i + 1).find((r) => r.type === 'request/response' && r.data.runId === recipe.data.runId && r.data.requestIndex === recipe.data.requestIndex)
    return { runId: recipe.data.runId, requestIndex: recipe.data.requestIndex, budget: recipe.data.budget, usage: response !== undefined && response.type === 'request/response' ? response.data.usage : null }
  }
  return null
}

function referencedRef(value: unknown, hash: string): Ref | null {
  if (typeof value !== 'object' || value === null) return null
  if (isRef(value) && value.hash === hash) return value
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    const found = referencedRef(child, hash)
    if (found !== null) return found
  }
  return null
}
