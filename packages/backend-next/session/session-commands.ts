import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import type { SessionBudget, SessionStatus } from '@onething/contract/session'
import type { Attachment, Inline } from '@onething/contract/shapes'
import { emptyFold, fold as foldRecord, type FoldedAssistantMessage, type FoldedSession, type FoldedUserMessage } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type ExtRecord, type PermissionDecision, type RunOutcome, type SealedSessionRecord } from '@onething/contract/session-records'
import { appendable, type TurnOverride, type TurnSetup, type SessionEnvironment } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { ExtensionHost } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { PermissionDesk, PermissionRequest } from '@onething/backend-next/permission'
import type { InFlightPart, ModelCalls } from '@onething/backend-next/provider-call'
import type { SignalBus } from '@onething/backend-next/signal'
import type { Toolkit } from '@onething/backend-next/toolkit'
import { attachmentInputsOf, prepareAttachments, rejectUnsupportedByModel, SESSION_FILES_DIR, type AttachmentInput } from './session-attachments.js'
import { SessionEnvironmentState } from './session-environment.js'
import type { ExecutorRegistry } from './session-executors.js'
import type { SessionIndex } from './session-index.js'
import type { SessionAppended, SessionLedger } from './session-ledger.js'
import { SessionRecorder } from './session-recorder.js'
import { Run, setupTurn, type RunAbortedBy, type RunResult } from './session-run.js'
import { Steering } from './session-steering.js'

export const ENVIRONMENT_CHANGED_SIGNAL = 'session.environment-changed'

const INTERRUPTED_RUN_ERROR = { name: 'Interrupted', message: '后端重启时这一轮没有收场' } as const

const INTERRUPTED_TOOL_CALL_TEXT = '后端重启时这次调用没有收场'

type MessageSource = 'user' | `ext:${string}` | `job:${string}`

type TurnMessage = TurnSetup['userMessage']

interface UserMessageDraft {
  readonly id: string
  readonly content: Inline
  readonly source: MessageSource
}

class RunPlace {
  readonly steering = new Steering()
  readonly released: Promise<RunResult | null>
  run: Run | null = null
  abortedBy: RunAbortedBy | null = null
  private resolveReleased!: (result: RunResult | null) => void

  constructor(readonly branchId: string, readonly userMessageId: string, readonly runId: string) {
    this.released = new Promise((resolve) => { this.resolveReleased = resolve })
  }

  release(result: RunResult | null): void {
    this.resolveReleased(result)
  }
}

export class RunRejectedError extends Error {
  constructor(readonly runId: string, readonly by: string, readonly reason: string) {
    super(`这一轮被 ${by} 拒发:${reason}`)
    this.name = 'RunRejectedError'
  }
}

export class SessionBusyError extends Error {
  constructor(readonly sessionId: string, readonly branchId: string, readonly runId: string) {
    super(`会话 ${sessionId} 的分支 ${branchId} 正有一轮在跑,给定 runId ${runId} 的消息不并入别人的轮`)
    this.name = 'SessionBusyError'
  }
}

export interface SessionDeps {
  readonly stages: ExtensionHost
  readonly models: ModelCalls
  readonly toolkit: Toolkit
  readonly permissions: PermissionDesk
  readonly executors: ExecutorRegistry
  readonly signals: SignalBus
  readonly index: SessionIndex | null
  readonly defaults: { readonly providerId: string; readonly modelId: string }
  readonly extensionsRevision: () => string
  readonly log: Logger
  readonly clock: Clock
}

export interface SendInput {
  readonly text: Inline
  readonly attachments?: readonly AttachmentInput[]
  readonly messageId?: string
  readonly source?: MessageSource
  readonly runId?: string
  readonly branchId?: string
  readonly override?: Pick<TurnOverride, 'providerId' | 'modelId'>
}

export interface BranchInput {
  readonly fromMessageId: string
  readonly title?: string
  readonly branchId?: string
}

export interface SendResult {
  readonly messageId: string
  readonly runId: string
  readonly steered: boolean
}

export class Session {
  private state: FoldedSession
  private readonly places = new Map<string, RunPlace>()
  private revision = 0
  private readonly environmentState: SessionEnvironmentState

  private constructor(readonly id: string, private readonly ledger: SessionLedger, state: FoldedSession, private readonly deps: SessionDeps) {
    this.state = state
    this.environmentState = new SessionEnvironmentState({
      stages: deps.stages, toolkit: deps.toolkit, log: deps.log.child('environment'),
      onChanged: (environment) => deps.signals.emit(ENVIRONMENT_CHANGED_SIGNAL, { sessionId: id, environment }),
    })
  }

  static async open(id: string, ledger: SessionLedger, deps: SessionDeps): Promise<Session> {
    const records = await ledger.read()
    const state = records.reduce((acc, record) => foldRecord(acc, record), emptyFold(id))
    return new Session(id, ledger, state, deps)
  }

  onAppended(info: SessionAppended): void {
    this.state = foldRecord(this.state, info.record)
    if (info.record.type !== 'message/user') return
    const place = this.places.get(info.record.data.branchId)
    if (place !== undefined && info.record.data.id !== place.userMessageId) place.steering.push(info.record.data.id)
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

  fold(): FoldedSession {
    return this.state
  }

  environment(): SessionEnvironment {
    return this.environmentState.current({ meta: this.state.meta, ext: this.state.ext, defaults: this.deps.defaults, extensionsRevision: this.deps.extensionsRevision(), sessionRevision: this.revision, tools: this.deps.toolkit.residentIds(), loadedTools: this.state.meta.loadedTools ?? [] })
  }

  async loadTools(names: readonly string[]): Promise<{ loadedTools: readonly string[] }> {
    const unique = [...new Set(names)]
    const unknown = unique.filter((name) => this.deps.toolkit.tierOf(name) === null)
    if (unknown.length > 0) throw new ContractError('TOOL_NOT_FOUND', `登记表里没有这些工具或工具集合:${unknown.join(', ')}`)
    const resident = unique.filter((name) => this.deps.toolkit.tierOf(name) === 'resident')
    if (resident.length > 0) throw new ContractError('TOOL_NOT_ON_DEMAND', `这些是常驻工具或只含常驻工具的集合,不用加载:${resident.join(', ')}`)
    await this.ledger.append({ type: 'tools/loaded', data: { names: unique, by: 'user' } })
    return { loadedTools: this.state.meta.loadedTools ?? [] }
  }

  invalidate(): void {
    this.revision += 1
    this.environment()
  }

  async branch(input: BranchInput): Promise<{ branchId: string }> {
    const from = this.state.messages.find((m) => m.id === input.fromMessageId && !m.deleted)
    if (from === undefined) throw new ContractError('MESSAGE_NOT_FOUND', `会话 ${this.id} 里没有消息 ${input.fromMessageId},或它已删除`)
    const branchId = input.branchId ?? randomUUID()
    if (Object.hasOwn(this.state.branches, branchId)) throw new Error(`分支 ${branchId} 在会话 ${this.id} 里已经有了`)
    await this.ledger.append({ type: 'branch/created', data: {
      branchId, parentBranchId: from.branchId, fromMessageId: from.id,
      ...(input.title === undefined ? {} : { title: input.title }),
    } })
    return { branchId }
  }

  async send(input: SendInput): Promise<SendResult> {
    const branchId = input.branchId ?? ROOT_BRANCH_ID
    this.requireBranch(branchId)
    const override = input.override ?? {}
    const attachments = await prepareAttachments(input.attachments ?? [], path.join(this.ledger.dir, SESSION_FILES_DIR))
    if (attachments.length > 0) {
      const environment = this.environment()
      const providerId = override.providerId ?? environment.providerId
      const modelId = override.modelId ?? environment.modelId
      rejectUnsupportedByModel(attachments, attachmentInputsOf(this.deps.models.info(providerId, modelId)), `${providerId}/${modelId}`)
    }
    const message: UserMessageDraft = { id: input.messageId ?? randomUUID(), content: input.text, source: input.source ?? 'user' }
    const holder = this.places.get(branchId) ?? null
    if (input.runId !== undefined) {
      if (holder !== null) throw new SessionBusyError(this.id, branchId, input.runId)
      if (this.state.messages.some((m) => m.role === 'assistant' && m.id === input.runId)) throw new Error(`runId ${input.runId} 在会话 ${this.id} 里已经用过`)
    }
    if (holder !== null) {
      await this.appendUserMessage(message, branchId, attachments)
      const current = this.places.get(branchId)
      if (current !== undefined) return { messageId: message.id, runId: current.runId, steered: true }
      if (holder.steering.has(message.id)) return { messageId: message.id, runId: holder.runId, steered: true }
      return this.startTurn(this.occupy(branchId, message.id), message, override)
    }
    const place = this.occupy(branchId, message.id, input.runId)
    try {
      await this.appendUserMessage(message, branchId, attachments)
    } catch (err) {
      this.release(place, null)
      throw err
    }
    return this.startTurn(place, message, override)
  }

  private requireBranch(branchId: string): void {
    if (!Object.hasOwn(this.state.branches, branchId)) throw new ContractError('BRANCH_NOT_FOUND', `会话 ${this.id} 里没有分支 ${branchId}`)
  }

  private occupy(branchId: string, userMessageId: string, runId: string = randomUUID()): RunPlace {
    const place = new RunPlace(branchId, userMessageId, runId)
    this.places.set(branchId, place)
    return place
  }

  private appendUserMessage(message: UserMessageDraft, branchId: string, attachments: readonly Attachment[]): Promise<number> {
    return this.ledger.append({ type: 'message/user', data: { id: message.id, branchId, content: message.content, attachments, source: message.source } })
  }

  private async startTurn(place: RunPlace, userMessage: TurnMessage, override: TurnOverride): Promise<SendResult> {
    try {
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
        branchId: place.branchId, userMessageId: userMessage.id,
        providerId: setup.override.providerId ?? environment.providerId, modelId: setup.override.modelId ?? environment.modelId,
        environmentHash: environment.inputsHash,
        environment: { blocks: [...environment.promptTurn, ...setup.promptEphemeral] },
      })
      for (const change of setupChanges) recorder.stageChanged(change.stage, change.by, change.fields)
      if (setup.reject !== null) {
        await recorder.runRejected(setup.reject.by.startsWith('ext:') ? (setup.reject.by as `ext:${string}`) : `ext:${setup.reject.by}`, setup.reject.reason)
        throw new RunRejectedError(place.runId, setup.reject.by, setup.reject.reason)
      }
      const run = new Run({
        setup, environment, recorder, stages: this.deps.stages, models: this.deps.models, toolkit: this.deps.toolkit, permissions: this.deps.permissions,
        executors: this.deps.executors, steering: place.steering, fold: () => this.state, blobs: this.ledger.blobs, log: this.deps.log.child('run'), clock: this.deps.clock,
      })
      place.run = run
      if (place.abortedBy !== null) run.abort(place.abortedBy)
      void run.start().then((result) => { this.release(place, result) })
      return { messageId: userMessage.id, runId: place.runId, steered: false }
    } catch (err) {
      this.release(place, null)
      throw err
    }
  }

  private release(place: RunPlace, result: RunResult | null): void {
    this.places.delete(place.branchId)
    const next = place.abortedBy === null && place.steering.pending() ? latestUserMessageOf(this.state, place.branchId) : null
    if (next !== null) {
      this.startTurn(this.occupy(place.branchId, next.id), next, {}).catch((err: unknown) => { this.deps.log.warn('follow-up turn did not start', { sessionId: this.id, branchId: place.branchId, messageId: next.id, err }) })
    }
    place.release(result)
  }

  abort(by: RunAbortedBy = 'user', branchId?: string): boolean {
    const places = this.placesOf(branchId)
    for (const place of places) {
      place.abortedBy = by
      place.run?.abort(by)
    }
    return places.length > 0
  }

  private placesOf(branchId: string | undefined): RunPlace[] {
    if (branchId === undefined) return [...this.places.values()]
    const place = this.places.get(branchId)
    return place === undefined ? [] : [place]
  }

  respondPermission(requestId: string, decision: PermissionDecision): boolean {
    return this.deps.permissions.respond(requestId, decision)
  }

  pendingPermissions(): readonly PermissionRequest[] {
    return this.deps.permissions.pending(this.id)
  }

  async idle(branchId?: string): Promise<RunResult | null> {
    let result: RunResult | null = null
    for (let places = this.placesOf(branchId); places.length > 0; places = this.placesOf(branchId)) result = (await places[0].released) ?? result
    return result
  }

  busy(): boolean {
    return this.places.size > 0
  }

  status(): SessionStatus {
    const runningBranches = runningBranchesOf(this.state)
    return { running: runningBranches.length > 0, runningBranches, pendingPermissions: unansweredPermissionsOf(this.state), lastRunOutcome: lastRunOutcomeOf(this.state) }
  }

  inFlight(branchId: string = ROOT_BRANCH_ID): { runId: string; parts: readonly InFlightPart[] } | null {
    const place = this.places.get(branchId)
    if (place === undefined) return null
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
    return this.ledger.readScratch(callId)
  }

  async budget(): Promise<SessionBudget | null> {
    const records = await this.records()
    for (let i = records.length - 1; i >= 0; i--) {
      const recipe = records[i]
      if (recipe.type !== 'request/recipe' || recipe.data.budget === undefined) continue
      const response = records.slice(i + 1).find((r) => r.type === 'request/response' && r.data.runId === recipe.data.runId && r.data.requestIndex === recipe.data.requestIndex)
      return { runId: recipe.data.runId, requestIndex: recipe.data.requestIndex, budget: recipe.data.budget, usage: response !== undefined && response.type === 'request/response' ? response.data.usage : null }
    }
    return null
  }

  async close(): Promise<void> {
    this.abort('system')
    await this.idle()
    await this.ledger.close()
  }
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

function latestUserMessageOf(state: FoldedSession, branchId: string): FoldedUserMessage | null {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]
    if (message.role === 'user' && !message.deleted && message.branchId === branchId) return message
  }
  return null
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
