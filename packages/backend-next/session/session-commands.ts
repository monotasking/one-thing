import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import type { SettingRow } from '@onething/contract/task'
import type { MemorySources, RequestPreview, SessionBlob, SessionBudget, SessionStatus, ToolCatalogItem } from '@onething/contract/session'
import { isRef, type Attachment, type Inline, type Ref } from '@onething/contract/shapes'
import { sessionStatusOf, streamingAssistantsOf } from '@onething/contract/session-status'
import { emptyFold, fold as foldRecord, ownSettings, ownWorkdir, ownYolo, type FoldedAssistantMessage, type FoldedMessage, type FoldedSession } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type ExtRecord, type ModelSwap, type SealedSessionRecord, type SessionOrigin } from '@onething/contract/session-records'
import { appendable, type CallFact, type ModelChoice, type ModelMessage, type OpenName, type TurnOverride, type TurnSetup, type SessionTask } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { HandleGift, HandleSources } from '@onething/backend-next/handle'
import type { ExtensionHost, ExtensionTexts } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { PermissionDesk, PermissionReply, PermissionRequest } from '@onething/backend-next/permission'
import type { InFlightPart, ModelCalls } from '@onething/backend-next/provider-call'
import type { SignalBus } from '@onething/backend-next/signal'
import { clipToFile, OUTPUT_HANDLE_KIND, TOOLKIT_RUNNER_TEXT_FILE, type ToolOutputs, type Toolkit } from '@onething/backend-next/toolkit'
import { resolveAttachments, resolveIoOf } from './session-attachment-resolve.js'
import { attachmentInputsOf, prepareAttachments, rejectUnsupportedByModel, SESSION_FILES_DIR, type AttachmentInput } from './session-attachments.js'
import { changedBlocks } from './session-context-update.js'
import type { SessionSettings, SettingsChange } from './session-settings.js'
import { SessionContributions } from './session-contributions.js'
import { stableJson } from './session-task-hash.js'
import { SessionTaskState, identityOf, sameModel, yoloOf, type TaskInputs, type ThinkingOf } from './session-task.js'
import type { ExecutorRegistry } from './session-executors.js'
import type { SessionIndex } from './session-index.js'
import type { SessionAppended, SessionLedger } from './session-ledger.js'
import { compactionOnRequest, systemOf } from './session-compact.js'
import { composeSystem, landingProblem, landingRejection, lastShownEnvironment, modelHistoryOf } from './session-model-view.js'
import { requestPreviewOf } from './session-request-preview.js'
import { HOP_LIMIT, type Standing } from './session-hops.js'
import { SessionDelivery, type HeldMessage, type MessageSource, type PostedNotice, type RunPlace, type SendResult, type UserMessageDraft } from './session-delivery.js'
import { SESSION_WAKE_TEXT_FILE, wakeText, type WakeCall } from './session-wake.js'
import type { NoticeBoard } from './session-notices.js'
import { handleReserver, sessionHandles } from './session-handles.js'
import type { GiftArrival, ReceivedGift } from './session-relatives.js'
import { renumbered } from './session-fork.js'
import { SessionRecorder } from './session-recorder.js'
import { SessionRelays } from './session-relays.js'
import { Run, setupTurn, type RunAbortedBy, type RunResult, type TurnSetupResult } from './session-run.js'

export const TASK_CHANGED_SIGNAL = 'task.changed'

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
  readonly outputs: Pick<ToolOutputs, 'read' | 'save' | 'give' | 'bytesOf' | 'dirOf' | 'removeUnrecordedSession'>
  readonly permissions: PermissionDesk
  readonly executors: ExecutorRegistry
  readonly signals: SignalBus
  readonly index: SessionIndex | null
  readonly defaults: { readonly providerId: string; readonly modelId: string }
  readonly thinking: ThinkingOf
  readonly settings: SessionSettings
  readonly extensionsRevision: () => string
  readonly log: Logger
  readonly clock: Clock
  readonly notices: NoticeBoard
  readonly calls: { facts(sessionId: string): readonly CallFact[]; stopAll(sessionId: string): Promise<number> }
  readonly handleSources: HandleSources
}

export interface SendInput {
  readonly text: Inline
  readonly clipAs?: string
  readonly attachments?: readonly AttachmentInput[]
  readonly messageId?: string
  readonly source?: MessageSource
  readonly origin?: SessionOrigin
  readonly runId?: string
  readonly branchId?: string
  readonly hops?: number
  readonly override?: Pick<TurnOverride, 'providerId' | 'modelId'>
}

export interface BranchInput {
  readonly fromMessageId: string | null
  readonly title?: string
  readonly branchId?: string
  readonly current?: boolean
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

export type ManualCompaction = Pick<CompactionInput, 'throughMessageId' | 'summary' | 'by'>

interface Turn {
  readonly setup: TurnSetup
  readonly task: SessionTask
  readonly recorder: SessionRecorder
}

const letGo = (opened: Promise<() => void> | null): void => { void opened?.then((release) => { release() }, () => undefined) }

const GIFT_WHOLE_BYTES = 4 * 1024

const KEYS_THAT_KEEP_MODEL: ReadonlySet<string> = new Set(['thinking', 'yolo', 'workdir', 'tools'])

export class Session {
  private state: FoldedSession
  private readonly delivery: SessionDelivery
  private readonly relays: SessionRelays
  private deleting = false
  private finishing: Promise<void> | null = null
  private revision = 0
  private readonly reserveHandle = handleReserver(() => this.state)
  private readonly taskState: SessionTaskState
  private manualCompaction: Promise<unknown> = Promise.resolve()
  private readonly contributions: SessionContributions

  private constructor(readonly id: string, private readonly ledger: SessionLedger, state: FoldedSession, private readonly deps: SessionDeps) {
    this.state = state
    this.delivery = new SessionDelivery({
      sessionId: id, ledger, state: () => this.state, isLive: () => this.isLive(),
      begin: (place, opener) => this.startTurn(place, opener, {}), signals: deps.signals, log: deps.log,
    })
    this.relays = new SessionRelays({ sessionId: id, state: () => this.state, board: deps.notices, log: deps.log })
    this.taskState = new SessionTaskState({
      stages: deps.stages, toolkit: deps.toolkit, thinking: deps.thinking, settings: deps.settings,
      modelInfo: (spaceId, providerId, modelId) => deps.models.info(spaceId, providerId, modelId), log: deps.log.child('task'),
      onChanged: () => deps.signals.emit(TASK_CHANGED_SIGNAL, { id }),
    })
    this.contributions = new SessionContributions({
      stages: deps.stages, clock: deps.clock, log: deps.log.child('contributions'), onAnswered: () => { this.task() },
      chosenProvider: () => this.taskState.chosenModel(this.taskInputs()).providerId,
      question: () => {
        const inputs = this.taskInputs()
        return { identity: identityOf(inputs.meta), ext: inputs.ext, own: ownSettings(inputs.meta), settings: this.taskState.withoutContributions(inputs) }
      },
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

  async inherit(records: readonly SealedSessionRecord[]): Promise<readonly SessionAppended[]> {
    const appended = await this.ledger.inherit(renumbered(records, this.ledger.seq))
    this.state = appended.reduce((state, { record }) => foldRecord(state, record), this.state)
    return appended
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

  task(): SessionTask {
    if (this.isLive()) this.contributions.refresh()
    return this.taskState.current(this.taskInputs(), this.contributions.current())
  }

  private taskInputs(): TaskInputs {
    return { meta: this.state.meta, ext: this.state.ext, defaults: this.deps.defaults, extensionsRevision: this.deps.extensionsRevision(), sessionRevision: this.revision, tools: this.deps.toolkit.defaultIds(), projectYolo: this.projectYolo(), calls: this.deps.calls.facts(this.id), names: this.openNames() }
  }

  private openNames(): readonly OpenName[] {
    return this.deps.handleSources.namesOf(identityOf(this.state.meta)).map(({ source: _source, ...name }) => name)
  }

  memorySources(): MemorySources {
    const task = this.task()
    const by = this.taskState.sources()
    const { attribution } = composeSystem(task.settings.systemPrompt, task.memory.system, this.deps.toolkit.usage(task.settings.tools))
    return {
      system: attribution.system.map(({ name, text }) => ({ id: name, text, by: by.get(task.settings.systemPrompt.mode === 'replace' ? 'systemPrompt' : `system.${name}`) ?? 'core' })),
      turn: task.memory.turn.map(({ key }) => ({ key, by: by.get(`turn.${key}`) ?? 'core' })),
    }
  }

  requestPreview(branchId: string = this.state.currentBranchId): RequestPreview {
    this.requireBranch(branchId)
    const task = this.task()
    const blocks = changedBlocks(lastShownEnvironment(this.state, branchId), task.memory.turn)
    return requestPreviewOf(task, blocks, this.deps.toolkit.surface(task.settings.tools), this.deps.toolkit.usage(task.settings.tools))
  }

  tools(): { items: readonly ToolCatalogItem[] } {
    return { items: this.deps.toolkit.catalog(this.task().settings.tools) }
  }

  settingRows(): readonly SettingRow[] {
    this.task()
    return this.taskState.settingRows()
  }

  async configure(change: SettingsChange): Promise<{ settingRows: SettingRow[] }> {
    this.requireLive()
    const { set = {}, clear = [] } = change
    const both = clear.filter((key) => Object.hasOwn(set, key))
    if (both.length > 0) throw new ContractError('SETTING_INVALID', `同一格不能又填又清:${both.join('、')}`)
    this.deps.settings.requireClearable(clear, ownSettings(this.state.meta))
    const accepted = await this.deps.settings.checked(set, { identity: identityOf(this.state.meta), workdir: ownWorkdir(this.state.meta), model: this.modelAfter(set, clear) })
    const { workdir } = accepted
    if (typeof workdir === 'string' && workdir !== ownWorkdir(this.state.meta)) {
      this.requireNoThreads()
      await this.delivery.exclusively(async () => {
        this.requireLive()
        if (this.busy()) throw new ContractError('SESSION_RUNNING', `会话 ${this.id} 有轮在跑,不能换工作目录;等它收场或先中止`)
        await this.recordConfigured(accepted, clear)
      })
    } else {
      this.requireLive()
      await this.recordConfigured(accepted, clear)
    }
    return { settingRows: [...this.settingRows()] }
  }

  private async recordConfigured(accepted: Readonly<Record<string, unknown>>, clear: readonly string[]): Promise<void> {
    const { settings } = this.state.meta
    const set = Object.fromEntries(Object.entries(accepted).filter(([key, value]) => settings[key] === undefined || settings[key].by !== 'user' || stableJson(settings[key].value) !== stableJson(value)))
    const cleared = clear.filter((key) => settings[key] !== undefined)
    if (Object.keys(set).length === 0 && cleared.length === 0) return
    await this.ledger.append({ type: 'session/configured', data: { ...(Object.keys(set).length === 0 ? {} : { set }), ...(cleared.length === 0 ? {} : { clear: cleared }), by: 'user' } })
  }

  private modelAfter(set: Readonly<Record<string, unknown>>, clear: readonly string[]): ModelChoice | null {
    if (set.model !== undefined) return set.model as ModelChoice
    const modelMayChange = clear.includes('model') || (ownSettings(this.state.meta).model === undefined && [...Object.keys(set), ...clear].some((key) => !KEYS_THAT_KEEP_MODEL.has(key) || (key === 'workdir' && this.state.meta.kind === 'chat')))
    if (modelMayChange) return null
    const { providerId, modelId } = this.task().settings
    return { providerId, modelId }
  }

  private projectYolo(): boolean | null {
    const projectId = this.state.meta.parentSessionId
    if (projectId === undefined) return null
    const project = this.deps.index?.get(projectId)
    return project != null && ownYolo(project.meta)
  }

  private yolo(): boolean {
    return yoloOf(this.state.meta, this.projectYolo()).value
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

  isLive(): boolean {
    return !this.deleting && !this.state.meta.deleted
  }

  private requireLive(): void {
    if (!this.isLive()) throw new ContractError('SESSION_NOT_FOUND', `会话 ${this.id} 已删除`)
  }

  async exitAsThread(ok: boolean, summary: string, by: 'agent' | 'user'): Promise<void> {
    this.requireLive()
    if (this.state.meta.parentSessionId === undefined) throw new ContractError('NOT_A_THREAD', `会话 ${this.id} 不是线程(没有父会话),没有退出这回事`)
    await this.ledger.append({ type: 'session/exited', data: { ok, summary, by } })
  }

  async reopen(): Promise<boolean> {
    this.requireLive()
    if (this.state.meta.exit === undefined) return false
    await this.ledger.append({ type: 'session/reopened', data: { by: 'user' } })
    return true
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
    throw new ContractError('SESSION_HAS_CHILDREN', `会话 ${this.id} 还有没删的线程:${named};先删线程`, { threads: threads.map((row) => row.meta.id) })
  }

  invalidate(): void {
    this.revision += 1
    this.task()
  }

  async branch(input: BranchInput): Promise<{ branchId: string }> {
    this.requireLive()
    this.requireNoChannel('开分支')
    return this.delivery.exclusively(async () => {
      this.requireLive()
      const from = input.fromMessageId === null ? null : this.state.messages.find((m) => m.id === input.fromMessageId && !m.deleted)
      if (from === undefined) throw new ContractError('MESSAGE_NOT_FOUND', `会话 ${this.id} 里没有消息 ${input.fromMessageId},或它已删除`)
      this.requireBranchIdle(from?.branchId ?? ROOT_BRANCH_ID, '从这里开分支')
      if (input.current === true) this.requireBranchIdle(this.state.currentBranchId, '换下当前对话')
      return this.appendBranch(from, input)
    })
  }

  private async appendBranch(from: FoldedMessage | null, input: Omit<BranchInput, 'fromMessageId'>): Promise<{ branchId: string }> {
    const branchId = input.branchId ?? randomUUID()
    if (Object.hasOwn(this.state.branches, branchId)) throw new Error(`分支 ${branchId} 在会话 ${this.id} 里已经有了`)
    await this.ledger.append({ type: 'branch/created', data: {
      branchId, parentBranchId: from?.branchId ?? ROOT_BRANCH_ID, fromMessageId: from?.id ?? null,
      ...(input.title === undefined ? {} : { title: input.title }), current: input.current === true,
    } })
    return { branchId }
  }

  restore(branchId: string): Promise<{ branchId: string }> {
    return this.delivery.exclusively(async () => {
      this.requireLive()
      this.requireBranch(branchId)
      if (branchId !== this.state.currentBranchId) {
        this.requireBranchIdle(this.state.currentBranchId, '换下当前对话')
        await this.ledger.append({ type: 'branch/restored', data: { branchId } })
      }
      return { branchId }
    })
  }

  private requireNoChannel(doing: string): void {
    const { channel } = this.state.meta
    if (channel !== undefined) throw new ContractError('CHANNEL_NO_BRANCH', `会话 ${this.id} 接着渠道 ${channel.id},不能${doing}:渠道里只有一条对话`, { channel: channel.id })
  }

  private requireBranchIdle(branchId: string, doing: string): void {
    const place = this.delivery.placeOn(branchId)
    if (place !== null) throw new ContractError('SESSION_RUNNING', `会话 ${this.id} 的分支 ${branchId} 正有一轮 ${place.runId} 在跑,不能${doing};等它收场或先中止`, { branchId, runId: place.runId })
  }

  async send(input: SendInput): Promise<SendResult> {
    const { message, branchId, attachments, override } = await this.drafted(input)
    const placed = await this.delivery.startOrJoin(message, branchId, attachments, input.runId)
    return 'start' in placed ? this.startTurn(placed.start, message, override) : placed.joined
  }

  standing(branchId: string = this.state.currentBranchId): Standing {
    return this.delivery.standing(branchId)
  }

  async relay(input: SendInput, hops: number): Promise<SendResult | HeldMessage> {
    if (hops <= HOP_LIMIT) return this.send({ ...input, hops })
    const { message, branchId, attachments } = await this.drafted({ ...input, hops })
    const note = this.deps.texts.section(SESSION_WAKE_TEXT_FILE, 'held', { limit: HOP_LIMIT })
    return this.delivery.hold({ ...message, content: typeof message.content === 'string' ? `${message.content}\n${note}` : message.content }, branchId, attachments)
  }

  private async drafted(input: SendInput): Promise<{ readonly message: UserMessageDraft; readonly branchId: string | undefined; readonly attachments: readonly Attachment[]; readonly override: Pick<TurnOverride, 'providerId' | 'modelId'> }> {
    const { branchId } = input
    this.requireLive()
    if (branchId !== undefined) this.requireBranch(branchId)
    const override = input.override ?? {}
    const attachments = await prepareAttachments(input.attachments ?? [], path.join(this.ledger.dir, SESSION_FILES_DIR))
    await this.requireModelSees(attachments, override)
    const id = input.messageId ?? randomUUID()
    const message: UserMessageDraft = { id, content: await this.clipped(id, input), source: input.source ?? 'user', origin: input.origin ?? { sessionId: this.id, messageId: id }, ...(input.hops === undefined ? {} : { hops: input.hops }) }
    return { message, branchId, attachments, override }
  }

  private async clipped(messageId: string, { text, clipAs }: SendInput): Promise<Inline> {
    if (clipAs === undefined || typeof text !== 'string') return text
    const { text: kept } = await clipToFile(text, {
      save: () => this.deps.outputs.save(this.id, messageId, text),
      open: async (file) => {
        const name = this.reserveHandle()
        await this.ledger.append({ type: 'handle/opened', data: { name, source: { kind: OUTPUT_HANDLE_KIND, ref: file }, label: clipAs, file, from: null, note: null } })
        return name
      },
      phrase: (key, values) => this.deps.texts.section(TOOLKIT_RUNNER_TEXT_FILE, key, values),
      log: this.deps.log,
    })
    return kept
  }

  async receive(gift: HandleGift, { from, note }: GiftArrival): Promise<ReceivedGift> {
    this.requireLive()
    const file = await this.deps.outputs.give(gift.file, this.id)
    const source = gift.source.ref === gift.file ? { ...gift.source, ref: file } : gift.source
    const name = this.reserveHandle()
    await this.ledger.append({ type: 'handle/opened', data: { name, source, label: gift.label, file, from, note } })
    const row = { name: String(name), source, label: gift.label, file, from, note }
    const lines = (await this.deps.handleSources.get(source.kind)?.extent(row))?.last ?? 0
    const bytes = await this.deps.outputs.bytesOf(file)
    return { name, lines, bytes, text: gift.live || bytes > GIFT_WHOLE_BYTES ? null : (await fs.readFile(file, 'utf8')).trimEnd() }
  }

  async wake(calls: readonly WakeCall[], branchId: string): Promise<void> {
    if (calls.length === 0) return
    const id = randomUUID()
    const message: UserMessageDraft = { id, content: wakeText(this.deps.texts, calls), source: 'task', origin: { sessionId: this.id, messageId: id } }
    const placed = await this.delivery.wake(message, branchId)
    if (placed !== null && 'start' in placed) await this.startTurn(placed.start, message, {})
  }

  async retry(messageId: string): Promise<RetryResult> {
    this.requireLive()
    this.requireNoChannel('重试')
    const message = this.state.messages.find((m) => m.id === messageId && !m.deleted)
    if (message === undefined) throw new ContractError('MESSAGE_NOT_FOUND', `会话 ${this.id} 里没有消息 ${messageId},或它已删除`)
    if (message.role !== 'user') throw new ContractError('NOT_A_USER_MESSAGE', `消息 ${messageId} 是模型的回答,不是用户消息;重试给它上面那条用户消息`)
    await this.requireModelSees(message.attachments, {})
    const place = await this.delivery.exclusively(async () => {
      this.requireLive()
      this.requireBranchIdle(message.branchId, '重试')
      this.requireBranchIdle(this.state.currentBranchId, '重试')
      const { branchId } = await this.appendBranch(message, { current: true })
      return this.delivery.occupy(branchId, message.id, { sessionId: this.id, messageId: message.id })
    })
    const started = await this.startTurn(place, message, {})
    return { branchId: place.branchId, messageId: message.id, runId: started.runId }
  }

  async history(branchId: string = this.state.currentBranchId): Promise<{ readonly messages: ModelMessage[]; readonly seq: number }> {
    this.requireBranch(branchId)
    const fold = this.state
    const task = this.task()
    const model = this.deps.models.info(task.identity.spaceId, task.settings.providerId, task.settings.modelId)
    return { messages: await resolveAttachments(modelHistoryOf(fold, branchId, this.deps.texts), resolveIoOf(task, this.ledger.blobs, model, this.deps.texts)), seq: fold.lastSeq }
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

  compactNow(asked?: string): Promise<ManualCompaction> {
    const next = this.manualCompaction.then(() => this.compactOnRequest(asked ?? this.state.currentBranchId))
    this.manualCompaction = next.catch(() => undefined)
    return next
  }

  private async compactOnRequest(branchId: string): Promise<ManualCompaction> {
    this.requireLive()
    this.requireBranch(branchId)
    if (this.busy()) throw new ContractError('SESSION_RUNNING', `会话 ${this.id} 有轮在跑,不能压缩;等它收场或先中止`)
    const fold = this.state
    const { messages, seq } = await this.history(branchId)
    const task = this.task()
    const { providerId, modelId } = task.settings
    const { by, compaction: { throughMessageId, summary } } = await compactionOnRequest(
      { stages: this.deps.stages, models: this.deps.models, task, model: { providerId, modelId }, fold, branchId, messages },
      { sessionId: this.id, spaceId: task.identity.spaceId, runId: null, providerId, signal: new AbortController().signal, log: this.deps.log },
    )
    await this.compact({ branchId, throughMessageId, summary, by: `ext:${by}`, reason: 'manual', historySeq: seq })
    return { throughMessageId, summary, by: `ext:${by}` }
  }

  countTokens(messages: readonly ModelMessage[], asked?: ModelChoice): number {
    const task = this.task()
    const { providerId, modelId } = asked ?? task.settings
    return this.deps.models.countTokens({ sessionId: this.id, spaceId: task.identity.spaceId, providerId, modelId, system: systemOf(task), messages })
  }

  private async foldThrough(seq: number): Promise<FoldedSession> {
    return (await this.ledger.read()).filter((record) => record.seq <= seq).reduce((acc, record) => foldRecord(acc, record), emptyFold(this.id))
  }

  private async requireModelSees(attachments: readonly Attachment[], override: Pick<TurnOverride, 'providerId' | 'modelId'>): Promise<void> {
    if (attachments.length === 0) return
    if (this.contributions.needsWait()) await this.contributions.latest(new AbortController().signal)
    const task = this.task()
    const providerId = override.providerId ?? task.settings.providerId
    const modelId = override.modelId ?? task.settings.modelId
    rejectUnsupportedByModel(attachments, attachmentInputsOf(this.deps.models.info(this.state.meta.spaceId, providerId, modelId)), `${providerId}/${modelId}`)
  }

  private requireBranch(branchId: string): void {
    if (!Object.hasOwn(this.state.branches, branchId)) throw new ContractError('BRANCH_NOT_FOUND', `会话 ${this.id} 里没有分支 ${branchId}`)
  }

  private async startTurn(place: RunPlace, userMessage: TurnMessage, override: TurnOverride): Promise<SendResult> {
    const { setup, task, recorder, opened } = await this.openTurn(place, userMessage, override).catch(async (err: unknown) => {
      await this.delivery.finish(place, null)
      throw err
    })
    if (setup.reject !== null) {
      letGo(opened)
      const { by, reason } = setup.reject
      await this.delivery.finish(place, null, async () => { await recorder.runRejected(by.startsWith('ext:') ? (by as `ext:${string}`) : `ext:${by}`, reason) })
      throw new RunRejectedError(place.runId, by, reason)
    }
    const run = new Run({
      setup, task, recorder, stages: this.deps.stages, texts: this.deps.texts, models: this.deps.models, toolkit: this.deps.toolkit, permissions: this.deps.permissions,
      executors: this.deps.executors, fold: () => this.state, blobs: this.ledger.blobs, log: this.deps.log.child('run'), clock: this.deps.clock,
      origin: place.origin, exit: (ok, summary) => this.exitAsThread(ok, summary, 'agent'), yolo: () => this.yolo(), thinking: this.deps.thinking,
      handles: sessionHandles({
        fold: () => this.state, branchId: place.branchId, sources: this.deps.handleSources, reserve: this.reserveHandle, append: async (record) => { await recorder.append(record) },
        identity: () => this.task().identity, runId: place.runId, texts: this.deps.texts,
        keep: (text) => this.deps.outputs.save(this.id, `part-${randomUUID()}`, text),
        postFiles: (text, files) => this.postNotice(undefined, { kind: 'file', from: { sessionId: this.id, runId: place.runId, by: 'core' }, text: text ?? files.map((file) => file.name).join('、'), attachments: files }),
      }),
      release: (end, result, read) => this.delivery.finish(place, result, end, read),
      detachable: true,
      ...(opened === null ? {} : { opened }),
    })
    place.run = run
    if (place.abortedBy !== null) run.abort(place.abortedBy)
    void run.start()
    return { messageId: userMessage.id, runId: place.runId, steered: false, queued: false }
  }

  private async openTurn(place: RunPlace, userMessage: TurnMessage, override: TurnOverride): Promise<Turn & { readonly opened: Promise<() => void> | null }> {
    const providerId = override.providerId ?? this.taskState.chosenModel(this.taskInputs()).providerId
    const opened = this.deps.models.open(this.state.meta.spaceId, providerId, place.stopped)
    try {
      await opened.catch(() => undefined)
      const turn = await this.prepareTurn(place, userMessage, override)
      if ((turn.setup.override.providerId ?? turn.task.settings.providerId) === providerId) return { ...turn, opened }
      letGo(opened)
      return { ...turn, opened: null }
    } catch (err) {
      letGo(opened)
      throw err
    }
  }

  private async prepareTurn(place: RunPlace, userMessage: TurnMessage, override: TurnOverride): Promise<Turn> {
    if (this.contributions.needsWait()) await this.contributions.latest(place.stopped)
    const task = this.task()
    const missing = this.contributions.missing()
    const contributedSwap = this.taskState.modelSwap()
    const recorder = new SessionRecorder(this.ledger, place.runId)
    const baseSetup: TurnSetup = {
      runId: place.runId, sessionId: this.id, branchId: place.branchId,
      userMessage: { id: userMessage.id, content: userMessage.content, source: userMessage.source },
      task,
      isFirstInSession: this.state.messages.filter((m) => m.role === 'assistant').length === 0,
      override: { ...override }, askPolicy: { wait: 'forever', unanswered: 'ask-again' }, reject: null, promptEphemeral: appendable(),
    }
    const { setup, changes: setupChanges } = await setupTurn({ stages: this.deps.stages, base: baseSetup, log: this.deps.log })
    const modelSwap = this.modelSwapIn(setup, override, contributedSwap, setupChanges)
    await recorder.runStart({
      branchId: place.branchId, userMessageId: userMessage.id, origin: place.origin,
      providerId: setup.override.providerId ?? task.settings.providerId, modelId: setup.override.modelId ?? task.settings.modelId,
      ...(modelSwap === null ? {} : { modelSwap }), ...(missing.length === 0 ? {} : { withoutExtensions: missing }),
      environmentHash: task.inputsHash,
      environment: { turn: task.memory.turn, blocks: [...changedBlocks(lastShownEnvironment(this.state, place.branchId), task.memory.turn), ...setup.promptEphemeral] },
    })
    for (const change of setupChanges) recorder.stageChanged(change.stage, change.by, change.fields)
    return { setup, task, recorder }
  }

  private modelSwapIn({ override, task }: TurnSetup, asked: TurnOverride, contributed: ModelSwap | null, changes: TurnSetupResult['changes']): ModelSwap | null {
    const over = (choice: TurnOverride): ModelChoice => ({ providerId: choice.providerId ?? task.settings.providerId, modelId: choice.modelId ?? task.settings.modelId })
    const [before, after] = [over(asked), over(override)]
    if (sameModel(before, after)) return asked.modelId === undefined && asked.providerId === undefined ? contributed : null
    const by = changes.filter(({ fields }) => fields.includes('override')).at(-1)?.by
    const instead = asked.modelId === undefined && asked.providerId === undefined ? contributed?.instead ?? before : before
    return by === undefined || sameModel(instead, after) ? null : { by: this.deps.stages.nameOf(by), instead }
  }

  abort(by: RunAbortedBy = 'user', branchId?: string): boolean {
    return this.delivery.abort(by, branchId)
  }

  async stopFor(sessionId: string): Promise<{ readonly running: boolean; readonly calls: number }> {
    this.requireLive()
    const running = await this.delivery.stop(`session:${sessionId}`)
    return { running, calls: await this.deps.calls.stopAll(this.id) }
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
    return sessionStatusOf(this.state)
  }

  inFlight(branchId: string = this.state.currentBranchId): { runId: string; parts: readonly InFlightPart[] } | null {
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
    this.contributions.close()
    this.delivery.close()
    await this.idle()
    await this.ledger.close()
  }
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
