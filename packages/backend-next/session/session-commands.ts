import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { SessionBudget, SessionStatus } from '@onething/contract/session'
import type { Attachment, Inline } from '@onething/contract/shapes'
import { emptyFold, fold as foldRecord, type FoldedAssistantMessage, type FoldedSession, type FoldedUserMessage } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type ExtRecord, type PermissionDecision, type RunOutcome, type SealedSessionRecord } from '@onething/contract/session-records'
import { appendable, type TurnSetup, type SessionEnvironment } from '@onething/contract/stages'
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

  constructor(readonly userMessageId: string, readonly runId: string) {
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
  constructor(readonly sessionId: string, readonly runId: string) {
    super(`会话 ${sessionId} 正有一轮在跑,给定 runId ${runId} 的消息不并入别人的轮`)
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
}

export interface SendResult {
  readonly messageId: string
  readonly runId: string
  readonly steered: boolean
}

export class Session {
  private state: FoldedSession
  private place: RunPlace | null = null
  private revision = 0
  private readonly environmentState: SessionEnvironmentState

  private constructor(readonly id: string, private readonly ledger: SessionLedger, state: FoldedSession, private readonly deps: SessionDeps) {
    this.state = state
    this.environmentState = new SessionEnvironmentState({
      stages: deps.stages, log: deps.log.child('environment'),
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
    const place = this.place
    if (info.record.type === 'message/user' && place !== null && info.record.data.id !== place.userMessageId) place.steering.push(info.record.data.id)
  }

  async endInterruptedRun(): Promise<void> {
    const last = lastAssistantOf(this.state)
    if (last === null || last.status !== 'streaming') return
    for (const permission of this.state.permissions) {
      if (permission.runId !== last.id || permission.decision !== null) continue
      await this.ledger.append({ type: 'permission/answered', data: { requestId: permission.requestId, decision: 'deny', by: 'interrupted' } })
    }
    for (const part of last.parts) {
      if (part.kind !== 'tool' || part.status !== 'pending') continue
      await this.ledger.append({ type: 'toolCall/result', data: { runId: last.id, id: part.id, result: { text: INTERRUPTED_TOOL_CALL_TEXT }, ok: false } })
    }
    await this.ledger.append({ type: 'run/end', data: { runId: last.id, outcome: 'failed', error: INTERRUPTED_RUN_ERROR } })
  }

  fold(): FoldedSession {
    return this.state
  }

  environment(): SessionEnvironment {
    return this.environmentState.current({ meta: this.state.meta, ext: this.state.ext, defaults: this.deps.defaults, extensionsRevision: this.deps.extensionsRevision(), sessionRevision: this.revision, tools: this.deps.toolkit.residentIds() })
  }

  invalidate(): void {
    this.revision += 1
    this.environment()
  }

  async send(input: SendInput): Promise<SendResult> {
    const attachments = await prepareAttachments(input.attachments ?? [], path.join(this.ledger.dir, SESSION_FILES_DIR))
    if (attachments.length > 0) {
      const { providerId, modelId } = this.environment()
      rejectUnsupportedByModel(attachments, attachmentInputsOf(this.deps.models.info(providerId, modelId)), `${providerId}/${modelId}`)
    }
    const message: UserMessageDraft = { id: input.messageId ?? randomUUID(), content: input.text, source: input.source ?? 'user' }
    const holder = this.place
    if (input.runId !== undefined) {
      if (holder !== null) throw new SessionBusyError(this.id, input.runId)
      if (this.state.messages.some((m) => m.role === 'assistant' && m.id === input.runId)) throw new Error(`runId ${input.runId} 在会话 ${this.id} 里已经用过`)
    }
    if (holder !== null) {
      await this.appendUserMessage(message, attachments)
      const current = this.place
      if (current !== null) return { messageId: message.id, runId: current.runId, steered: true }
      if (holder.steering.has(message.id)) return { messageId: message.id, runId: holder.runId, steered: true }
      return this.startTurn(this.occupy(message.id), message)
    }
    const place = this.occupy(message.id, input.runId)
    try {
      await this.appendUserMessage(message, attachments)
    } catch (err) {
      this.release(place, null)
      throw err
    }
    return this.startTurn(place, message)
  }

  private occupy(userMessageId: string, runId: string = randomUUID()): RunPlace {
    const place = new RunPlace(userMessageId, runId)
    this.place = place
    return place
  }

  private appendUserMessage(message: UserMessageDraft, attachments: readonly Attachment[]): Promise<number> {
    return this.ledger.append({ type: 'message/user', data: { id: message.id, branchId: ROOT_BRANCH_ID, content: message.content, attachments, source: message.source } })
  }

  private async startTurn(place: RunPlace, userMessage: TurnMessage): Promise<SendResult> {
    try {
      const environment = this.environment()
      const recorder = new SessionRecorder(this.ledger, place.runId)
      const baseSetup: TurnSetup = {
        runId: place.runId, sessionId: this.id, branchId: ROOT_BRANCH_ID,
        userMessage: { id: userMessage.id, content: userMessage.content, source: userMessage.source },
        environment,
        isFirstInSession: this.state.messages.filter((m) => m.role === 'assistant').length === 0,
        override: {}, askPolicy: { wait: 'forever', unanswered: 'ask-again' }, reject: null, promptEphemeral: appendable(),
      }
      const { setup, changes: setupChanges } = await setupTurn({ stages: this.deps.stages, base: baseSetup, log: this.deps.log })
      await recorder.runStart({
        branchId: ROOT_BRANCH_ID, userMessageId: userMessage.id,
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
    this.place = null
    const next = place.abortedBy === null && place.steering.pending() ? latestUserMessageOf(this.state) : null
    if (next !== null) {
      this.startTurn(this.occupy(next.id), next).catch((err: unknown) => { this.deps.log.warn('follow-up turn did not start', { sessionId: this.id, messageId: next.id, err }) })
    }
    place.release(result)
  }

  abort(by: RunAbortedBy = 'user'): boolean {
    const place = this.place
    if (place === null) return false
    place.abortedBy = by
    place.run?.abort(by)
    return true
  }

  respondPermission(requestId: string, decision: PermissionDecision): boolean {
    return this.deps.permissions.respond(requestId, decision)
  }

  pendingPermissions(): readonly PermissionRequest[] {
    return this.deps.permissions.pending(this.id)
  }

  async idle(): Promise<RunResult | null> {
    let result: RunResult | null = null
    for (let place = this.place; place !== null; place = this.place) result = (await place.released) ?? result
    return result
  }

  busy(): boolean {
    return this.place !== null
  }

  status(): SessionStatus {
    return { running: runningOf(this.state), pendingPermissions: unansweredPermissionsOf(this.state), lastRunOutcome: lastRunOutcomeOf(this.state) }
  }

  inFlight(): { runId: string; parts: readonly InFlightPart[] } | null {
    const place = this.place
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

function lastAssistantOf(state: FoldedSession): FoldedAssistantMessage | null {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]
    if (message.role === 'assistant') return message
  }
  return null
}

function latestUserMessageOf(state: FoldedSession): FoldedUserMessage | null {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]
    if (message.role === 'user' && !message.deleted && message.branchId === ROOT_BRANCH_ID) return message
  }
  return null
}

function unansweredPermissionsOf(state: FoldedSession): number {
  return state.permissions.filter((permission) => permission.decision === null).length
}

function runningOf(state: FoldedSession): boolean {
  return lastAssistantOf(state)?.status === 'streaming'
}

function lastRunOutcomeOf(state: FoldedSession): RunOutcome | null {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]
    if (message.role !== 'assistant') continue
    if (message.status === 'completed' || message.status === 'failed' || message.status === 'aborted') return message.status
  }
  return null
}
