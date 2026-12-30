import { randomUUID } from 'node:crypto'
import { ContractError } from '@onething/contract/contract-define'
import type { FoldedSession, FoldedUserMessage } from '@onething/contract/session-fold'
import type { NoticePosted, SessionOrigin } from '@onething/contract/session-records'
import type { Attachment, Inline } from '@onething/contract/shapes'
import type { Logger } from '@onething/backend-next/logging'
import type { SignalBus } from '@onething/backend-next/signal'
import type { SessionLedger } from './session-ledger.js'
import { NOTICE_SIGNAL } from './session-notices.js'
import type { Run, RunAbortedBy, RunRead, RunResult } from './session-run.js'
import { standingFrom, standingOf, type Standing } from './session-hops.js'

export type MessageSource = 'user' | 'task' | `ext:${string}` | `job:${string}` | `session:${string}`

export interface UserMessageDraft {
  readonly id: string
  readonly content: Inline
  readonly source: MessageSource
  readonly origin: SessionOrigin
  readonly hops?: number
}

export interface HeldMessage {
  readonly messageId: string
  readonly held: true
}

export interface SendResult {
  readonly messageId: string
  readonly runId: string
  readonly steered: boolean
  readonly queued: boolean
}

export type Arrival = { readonly start: RunPlace } | { readonly joined: SendResult }

export type PostedNotice = Omit<NoticePosted['data'], 'id' | 'branchId'> & { readonly id?: string }

interface QueuedTurn {
  readonly runId: string
  readonly origin: SessionOrigin
  readonly openerId: string
  stoppedBy?: RunAbortedBy
}

type StopKind = 'none' | 'user' | 'session' | 'system'

const RESTARTS: Readonly<Record<StopKind, (message: FoldedUserMessage) => boolean>> = {
  none: () => true,
  user: (message) => message.source !== 'task',
  session: (message) => message.source === 'user',
  system: () => false,
}

function stopKind(by: RunAbortedBy | null): StopKind {
  if (by === null) return 'none'
  if (by === 'user') return 'user'
  return by.startsWith('session:') ? 'session' : 'system'
}

const UNREAD: RunRead = { readThrough: null, mayContinue: false }

export class RunPlace {
  readonly released: Promise<RunResult | null>
  run: Run | null = null
  abortedBy: RunAbortedBy | null = null
  private readonly stopping = new AbortController()
  private resolveReleased!: (result: RunResult | null) => void

  constructor(readonly branchId: string, readonly userMessageId: string, readonly runId: string, readonly origin: SessionOrigin) {
    this.released = new Promise((resolve) => { this.resolveReleased = resolve })
  }

  get stopped(): AbortSignal {
    return this.stopping.signal
  }

  stop(by: RunAbortedBy): void {
    this.abortedBy = by
    this.stopping.abort()
    this.run?.abort(by)
  }

  release(result: RunResult | null): void {
    this.resolveReleased(result)
  }
}

export class SessionBusyError extends Error {
  constructor(readonly sessionId: string, readonly branchId: string, readonly runId: string) {
    super(`会话 ${sessionId} 的分支 ${branchId} 正有一轮在跑,给定 runId ${runId} 的消息不并入别人的轮`)
    this.name = 'SessionBusyError'
  }
}

export interface SessionDeliveryDeps {
  readonly sessionId: string
  readonly ledger: SessionLedger
  readonly state: () => FoldedSession
  readonly isLive: () => boolean
  readonly begin: (place: RunPlace, opener: FoldedUserMessage) => Promise<unknown>
  readonly signals: SignalBus
  readonly log: Logger
}

export class SessionDelivery {
  private readonly places = new Map<string, RunPlace>()
  private readonly releasing = new Set<RunPlace>()
  private readonly queues = new Map<string, QueuedTurn[]>()
  private readonly standings = new Map<string, Standing>()
  private arriving: Promise<unknown> = Promise.resolve()
  private closed = false

  constructor(private readonly deps: SessionDeliveryDeps) {}

  exclusively<T>(task: () => Promise<T> | T): Promise<T> {
    const next = this.arriving.then(task)
    this.arriving = next.catch(() => undefined)
    return next
  }

  startOrJoin(message: UserMessageDraft, asked: string | undefined, attachments: readonly Attachment[], givenRunId: string | undefined): Promise<Arrival> {
    return this.exclusively(async () => {
      if (!this.deps.isLive()) throw new ContractError('SESSION_NOT_FOUND', `会话 ${this.deps.sessionId} 已删除`)
      const branchId = this.branchFor(message, asked)
      const holder = this.places.get(branchId)
      if (givenRunId !== undefined) {
        if (holder !== undefined) throw new SessionBusyError(this.deps.sessionId, branchId, givenRunId)
        if (this.deps.state().messages.some((m) => m.role === 'assistant' && m.id === givenRunId)) throw new Error(`runId ${givenRunId} 在会话 ${this.deps.sessionId} 里已经用过`)
      }
      if (holder === undefined) return { start: await this.start(message, branchId, attachments, givenRunId) }
      if (holder.origin.sessionId === message.origin.sessionId) {
        await this.appendUserMessage(message, branchId, attachments, null)
        if (message.hops === undefined) this.noteStanding(branchId, this.userMessage(message.id))
        return { joined: { messageId: message.id, runId: holder.runId, steered: true, queued: false } }
      }
      return { joined: await this.queue(message, branchId, attachments) }
    })
  }

  private branchFor(message: UserMessageDraft, asked: string | undefined): string {
    const { currentBranchId } = this.deps.state()
    if (asked === undefined || asked === currentBranchId) return currentBranchId
    if (message.source === 'user') throw new ContractError('BRANCH_NOT_CURRENT', `会话 ${this.deps.sessionId} 的分支 ${asked} 不是当前对话,不能往上面接着说;先用 session.restore 恢复它`, { branchId: asked, currentBranchId })
    return asked
  }

  private landingOf(branchId: string | undefined): string {
    const { branches, currentBranchId } = this.deps.state()
    return branchId !== undefined && branches[branchId]?.aside === true ? branchId : currentBranchId
  }

  wake(message: UserMessageDraft, startedOn: string): Promise<Arrival | null> {
    return this.exclusively(async () => {
      if (!this.deps.isLive()) return null
      const branchId = this.landingOf(startedOn)
      const holder = this.places.get(branchId)
      if (holder === undefined) return { start: await this.start(message, branchId, [], undefined) }
      await this.appendUserMessage(message, branchId, [], null)
      return { joined: { messageId: message.id, runId: holder.runId, steered: true, queued: false } }
    })
  }

  hold(message: UserMessageDraft, asked: string | undefined, attachments: readonly Attachment[]): Promise<HeldMessage> {
    return this.exclusively(async () => {
      if (!this.deps.isLive()) throw new ContractError('SESSION_NOT_FOUND', `会话 ${this.deps.sessionId} 已删除`)
      await this.appendUserMessage(message, this.branchFor(message, asked), attachments, null, true)
      return { messageId: message.id, held: true }
    })
  }

  setAside(aboutMessageId: string | undefined, notice: PostedNotice): Promise<void> {
    return this.exclusively(async () => {
      const { sessionId, log } = this.deps
      if (!this.deps.isLive()) {
        log.warn('notice dropped: target session is deleted or being deleted', { to: sessionId, kind: notice.kind, from: notice.from.sessionId })
        return
      }
      const { id: givenId, ...rest } = notice
      if (givenId !== undefined && this.deps.state().notices.some((posted) => posted.id === givenId)) return
      const about = aboutMessageId === undefined ? null : this.userMessage(aboutMessageId)
      const id = givenId ?? randomUUID()
      await this.deps.ledger.append({ type: 'notice/posted', data: { id, branchId: this.landingOf(about?.branchId), ...rest } })
      this.deps.signals.emit(NOTICE_SIGNAL, { sessionId, id, kind: notice.kind })
    })
  }

  occupy(branchId: string, userMessageId: string, origin: SessionOrigin, runId: string = randomUUID()): RunPlace {
    const place = new RunPlace(branchId, userMessageId, runId, origin)
    this.places.set(branchId, place)
    return place
  }

  finish(place: RunPlace, result: RunResult | null, end: (() => Promise<void>) | null = null, read: RunRead = UNREAD): Promise<boolean> {
    return this.exclusively(async () => {
      const unanswered = read.mayContinue && place.abortedBy === null ? this.unansweredAfter(place, read.readThrough, RESTARTS.none) : null
      if (unanswered !== null) {
        this.noteStanding(place.branchId, unanswered)
        return false
      }
      this.places.delete(place.branchId)
      this.releasing.add(place)
      try {
        if (end !== null) await end()
      } finally {
        if (!this.closed) this.startNext(place, read.readThrough)
        this.releasing.delete(place)
        place.release(result)
      }
      return true
    })
  }

  resumeQueued(): void {
    const { messages } = this.deps.state()
    const started = new Set(messages.flatMap((m) => (m.role === 'assistant' ? [m.id] : [])))
    for (const message of messages) {
      if (message.role !== 'user' || message.deleted || message.queuedFor === undefined || started.has(message.queuedFor)) continue
      const runId = message.queuedFor
      const queue = this.queueOf(message.branchId)
      if (!queue.some((turn) => turn.runId === runId)) queue.push({ runId, origin: message.origin, openerId: message.id })
    }
    for (const branchId of this.queues.keys()) {
      if (!this.places.has(branchId)) this.startQueued(branchId)
    }
  }

  dropQueued(): void {
    this.queues.clear()
  }

  abort(by: RunAbortedBy, branchId?: string): boolean {
    const places = this.placesOf(branchId)
    for (const place of places) place.stop(by)
    return places.length > 0
  }

  async stop(by: RunAbortedBy): Promise<boolean> {
    const { messages } = this.deps.state()
    const askedByUser = new Set(messages.flatMap((message) => (message.role === 'user' && !message.deleted && message.source === 'user' && message.queuedFor !== undefined ? [message.queuedFor] : [])))
    for (const turn of [...this.queues.values()].flat()) {
      if (!askedByUser.has(turn.runId)) turn.stoppedBy = by
    }
    const running = this.abort(by)
    const stopping = (): RunPlace[] => [...this.places.values()].filter((place) => place.abortedBy === by)
    for (let places = stopping(); places.length > 0; places = stopping()) await Promise.all(places.map((place) => place.released))
    return running
  }

  async idle(branchId?: string): Promise<RunResult | null> {
    let result: RunResult | null = null
    for (let places = this.unreleased(branchId); places.length > 0; places = this.unreleased(branchId)) result = (await places[0].released) ?? result
    return result
  }

  standing(branchId: string): Standing {
    return this.standings.get(branchId) ?? standingOf(this.deps.state(), branchId)
  }

  busy(): boolean {
    return this.places.size > 0
  }

  placeOn(branchId: string): RunPlace | null {
    return this.places.get(branchId) ?? null
  }

  close(): void {
    this.closed = true
    this.abort('system')
  }

  private async start(message: UserMessageDraft, branchId: string, attachments: readonly Attachment[], runId: string | undefined): Promise<RunPlace> {
    const place = this.occupy(branchId, message.id, message.origin, runId)
    try {
      await this.appendUserMessage(message, branchId, attachments, null)
    } catch (err) {
      this.places.delete(branchId)
      place.release(null)
      throw err
    }
    this.noteStanding(branchId, this.userMessage(message.id))
    return place
  }

  private async queue(message: UserMessageDraft, branchId: string, attachments: readonly Attachment[]): Promise<SendResult> {
    const queue = this.queueOf(branchId)
    const waiting = queue.find((turn) => turn.origin.sessionId === message.origin.sessionId && turn.stoppedBy === undefined)
    const runId = waiting?.runId ?? randomUUID()
    await this.appendUserMessage(message, branchId, attachments, runId)
    if (waiting === undefined) queue.push({ runId, origin: message.origin, openerId: message.id })
    return { messageId: message.id, runId, steered: false, queued: true }
  }

  private queueOf(branchId: string): QueuedTurn[] {
    const existing = this.queues.get(branchId)
    if (existing !== undefined) return existing
    const created: QueuedTurn[] = []
    this.queues.set(branchId, created)
    return created
  }

  private appendUserMessage(message: UserMessageDraft, branchId: string, attachments: readonly Attachment[], queuedFor: string | null, held = false): Promise<number> {
    const root = message.origin.sessionId === this.deps.sessionId && message.origin.messageId === message.id
    return this.deps.ledger.append({ type: 'message/user', data: {
      id: message.id, branchId, content: message.content, attachments, source: message.source,
      ...(root ? {} : { origin: message.origin }),
      ...(queuedFor === null ? {} : { queuedFor }),
      ...(message.hops === undefined ? {} : { hops: message.hops }),
      ...(held ? { held } : {}),
    } })
  }

  private unansweredAfter(place: RunPlace, readThrough: number | null, restarts: (message: FoldedUserMessage) => boolean): FoldedUserMessage | null {
    const { messages, lastSeq } = this.deps.state()
    const after = readThrough ?? this.userMessage(place.userMessageId)?.seq ?? lastSeq
    let latest: FoldedUserMessage | null = null
    for (const message of messages) {
      if (message.role !== 'user' || message.deleted || message.branchId !== place.branchId || message.seq <= after || message.held === true) continue
      if (message.queuedFor === undefined && restarts(message)) latest = message
    }
    return latest
  }

  private startNext(ended: RunPlace, readThrough: number | null): void {
    const followUp = this.unansweredAfter(ended, readThrough, RESTARTS[stopKind(ended.abortedBy)])
    if (followUp !== null) {
      this.begin(this.occupy(ended.branchId, followUp.id, followUp.origin), followUp)
      return
    }
    this.startQueued(ended.branchId)
  }

  private startQueued(branchId: string): void {
    const turn = this.queues.get(branchId)?.shift()
    if (turn === undefined) return
    const opener = this.userMessage(turn.openerId)
    if (opener === null) {
      this.deps.log.warn('queued turn lost its opening message', { sessionId: this.deps.sessionId, branchId, runId: turn.runId, messageId: turn.openerId })
      this.startQueued(branchId)
      return
    }
    const place = this.occupy(branchId, opener.id, turn.origin, turn.runId)
    place.abortedBy = turn.stoppedBy ?? null
    this.begin(place, opener)
  }

  private noteStanding(branchId: string, message: FoldedUserMessage | null): void {
    if (message !== null && message.source !== 'task') this.standings.set(branchId, standingFrom(message))
  }

  private begin(place: RunPlace, opener: FoldedUserMessage): void {
    this.noteStanding(place.branchId, opener)
    this.deps.begin(place, opener).catch((err: unknown) => { this.deps.log.warn('follow-up turn did not start', { sessionId: this.deps.sessionId, branchId: place.branchId, messageId: opener.id, err }) })
  }

  private placesOf(branchId: string | undefined): RunPlace[] {
    if (branchId === undefined) return [...this.places.values()]
    const place = this.places.get(branchId)
    return place === undefined ? [] : [place]
  }

  private unreleased(branchId: string | undefined): RunPlace[] {
    return [...this.placesOf(branchId), ...[...this.releasing].filter((place) => branchId === undefined || place.branchId === branchId)]
  }

  private userMessage(messageId: string): FoldedUserMessage | null {
    return this.deps.state().messages.find((m): m is FoldedUserMessage => m.role === 'user' && m.id === messageId) ?? null
  }
}
