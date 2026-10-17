import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { SessionBudget, SessionStatus } from '@onething/contract/session'
import type { Inline } from '@onething/contract/shapes'
import { emptyFold, fold as foldRecord, type FoldedSession } from '@onething/contract/session-fold'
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
import { Run, setupTurn, type RunResult } from './session-run.js'
import { Steering } from './session-steering.js'

export const ENVIRONMENT_CHANGED_SIGNAL = 'session.environment-changed'

export class RunRejectedError extends Error {
  constructor(readonly runId: string, readonly by: string, readonly reason: string) {
    super(`这一轮被 ${by} 拒发:${reason}`)
    this.name = 'RunRejectedError'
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
  readonly source?: 'user' | `ext:${string}`
}

export interface SendResult {
  readonly messageId: string
  readonly runId: string
  readonly steered: boolean
}

export class Session {
  private state: FoldedSession
  private activeRun: Run | null = null
  private steering = new Steering()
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
  }

  fold(): FoldedSession {
    return this.state
  }

  environment(): SessionEnvironment {
    return this.environmentState.current({ meta: this.state.meta, ext: this.state.ext, defaults: this.deps.defaults, extensionsRevision: this.deps.extensionsRevision(), tools: this.deps.toolkit.residentIds() })
  }

  async send(input: SendInput): Promise<SendResult> {
    const attachments = await prepareAttachments(input.attachments ?? [], path.join(this.ledger.dir, SESSION_FILES_DIR))
    if (attachments.length > 0) {
      const { providerId, modelId } = this.environment()
      rejectUnsupportedByModel(attachments, attachmentInputsOf(this.deps.models.info(providerId, modelId)), `${providerId}/${modelId}`)
    }
    const messageId = input.messageId ?? randomUUID()
    const source = input.source ?? 'user'
    await this.ledger.append({ type: 'message/user', data: { id: messageId, branchId: ROOT_BRANCH_ID, content: input.text, attachments, source } })
    if (this.activeRun !== null) {
      this.steering.push()
      return { messageId, runId: this.activeRun.id, steered: true }
    }
    const environment = this.environment()
    const runId = randomUUID()
    const recorder = new SessionRecorder(this.ledger, runId)
    const baseSetup: TurnSetup = {
      runId, sessionId: this.id, branchId: ROOT_BRANCH_ID,
      userMessage: { id: messageId, content: input.text, source },
      environment,
      isFirstInSession: this.state.messages.filter((m) => m.role === 'assistant').length === 0,
      override: {}, askPolicy: { wait: 'forever', unanswered: 'ask-again' }, reject: null, promptEphemeral: appendable(),
    }
    const { setup, changes: setupChanges } = await setupTurn({ stages: this.deps.stages, base: baseSetup, log: this.deps.log })
    await recorder.runStart({
      branchId: ROOT_BRANCH_ID, userMessageId: messageId,
      providerId: setup.override.providerId ?? environment.providerId, modelId: setup.override.modelId ?? environment.modelId,
      environmentHash: environment.inputsHash,
      environment: { blocks: [...environment.promptTurn, ...setup.promptEphemeral] },
    })
    for (const change of setupChanges) recorder.stageChanged(change.stage, change.by, change.fields)
    if (setup.reject !== null) {
      await recorder.runRejected(setup.reject.by.startsWith('ext:') ? (setup.reject.by as `ext:${string}`) : `ext:${setup.reject.by}`, setup.reject.reason)
      throw new RunRejectedError(runId, setup.reject.by, setup.reject.reason)
    }
    this.steering = new Steering()
    const run = new Run({
      setup, environment, recorder, stages: this.deps.stages, models: this.deps.models, toolkit: this.deps.toolkit, permissions: this.deps.permissions,
      executors: this.deps.executors, steering: this.steering, fold: () => this.state, blobs: this.ledger.blobs, log: this.deps.log.child('run'), clock: this.deps.clock,
    })
    this.activeRun = run
    run.start().finally(() => { if (this.activeRun === run) this.activeRun = null })
    return { messageId, runId, steered: false }
  }

  abort(by: 'user' | `ext:${string}` = 'user'): boolean {
    if (this.activeRun === null) return false
    this.activeRun.abort(by)
    return true
  }

  respondPermission(requestId: string, decision: PermissionDecision): boolean {
    return this.deps.permissions.respond(requestId, decision)
  }

  pendingPermissions(): readonly PermissionRequest[] {
    return this.deps.permissions.pending(this.id)
  }

  async idle(): Promise<RunResult | null> {
    return this.activeRun === null ? null : this.activeRun.finished()
  }

  busy(): boolean {
    return this.activeRun !== null
  }

  status(): SessionStatus {
    return { running: runningOf(this.state), pendingPermissions: this.pendingPermissions().length, lastRunOutcome: lastRunOutcomeOf(this.state) }
  }

  inFlight(): { runId: string; parts: readonly InFlightPart[] } | null {
    if (this.activeRun === null) return null
    return { runId: this.activeRun.id, parts: this.deps.models.inFlight(this.activeRun.id) }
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
    await this.idle()
    await this.ledger.close()
  }
}

function runningOf(state: FoldedSession): boolean {
  const last = [...state.messages].reverse().find((message) => message.role === 'assistant')
  return last !== undefined && last.role === 'assistant' && last.status === 'streaming'
}

function lastRunOutcomeOf(state: FoldedSession): RunOutcome | null {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i]
    if (message.role !== 'assistant') continue
    if (message.status === 'completed' || message.status === 'failed' || message.status === 'aborted') return message.status
  }
  return null
}
