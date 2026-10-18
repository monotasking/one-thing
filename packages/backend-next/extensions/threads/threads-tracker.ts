import type { SealedSessionRecord, SessionKind } from '@onething/contract/session-records'
import type { ThreadRow } from '@onething/contract/threads'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { renderBoard, shortName } from './threads-board.js'
import { THREAD_STATUS_RECORD, threadRowOf } from './threads-status.js'

const TRACKED_RECORDS = new Set<string>([
  'session/created', 'session/renamed', 'session/deleted',
  'message/user', 'run/start', 'run/end', 'run/rejected', 'permission/asked', 'permission/answered',
  THREAD_STATUS_RECORD,
])

const WAKING_RECORDS = new Set<string>(['run/end', THREAD_STATUS_RECORD])

type RefreshMode = 'quiet' | 'announce' | 'announce-and-wake'

interface SessionPlace {
  readonly kind: SessionKind
  readonly parentSessionId: string | null
}

export interface ThreadsTrackerOptions {
  readonly wakeLeadOnBlocked: () => boolean
}

export class ThreadsTracker {
  private readonly places = new Map<string, SessionPlace>()
  private readonly boards = new Map<string, Map<string, ThreadRow>>()
  private readonly loaded = new Set<string>()
  private readonly shown = new Map<string, string | null>()
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly api: ExtensionApi, private readonly options: ThreadsTrackerOptions) {}

  observe(sessionId: string, record: SealedSessionRecord): void {
    if (!TRACKED_RECORDS.has(record.type)) return
    const place = this.places.get(sessionId)
    if (place?.kind === 'project' && record.type === 'message/user') this.reshow(sessionId)
    if (place !== undefined && place.parentSessionId === null) return
    void this.enqueue(() => this.onRecord(sessionId, record.type))
  }

  boardText(projectId: string): string | null {
    if (!this.loaded.has(projectId)) {
      void this.ensureLoaded(projectId)
      return null
    }
    return this.shown.get(projectId) ?? null
  }

  async rows(projectId: string): Promise<ThreadRow[]> {
    await this.ensureLoaded(projectId)
    await this.settled()
    return [...this.boardOf(projectId).values()].sort((a, b) => a.ordinal - b.ordinal)
  }

  settled(): Promise<void> {
    return this.queue
  }

  ensureLoaded(projectId: string): Promise<void> {
    if (this.loaded.has(projectId)) return Promise.resolve()
    return this.enqueue(() => this.load(projectId))
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task).catch((err: unknown) => { this.api.log.warn('threads refresh failed', { err }) })
    this.queue = next
    return next
  }

  private async onRecord(sessionId: string, type: string): Promise<void> {
    const place = await this.placeOf(sessionId)
    if (place === null || place.parentSessionId === null) return
    await this.refresh(sessionId, place.parentSessionId, WAKING_RECORDS.has(type) ? 'announce-and-wake' : 'announce')
    await this.load(place.parentSessionId)
  }

  private async load(projectId: string): Promise<void> {
    if (this.loaded.has(projectId)) return
    const project = await this.api.sessions.get(projectId)
    if (project.meta.kind !== 'project') return
    this.places.set(projectId, { kind: 'project', parentSessionId: null })
    const board = this.boardOf(projectId)
    for (const card of await this.api.sessions.children(projectId)) {
      if (!board.has(card.id)) await this.refresh(card.id, projectId, 'quiet')
    }
    this.loaded.add(projectId)
    this.reshow(projectId)
  }

  private async refresh(threadId: string, projectId: string, mode: RefreshMode): Promise<void> {
    const folded = await this.api.sessions.get(threadId)
    const board = this.boardOf(projectId)
    if (folded.meta.deleted) {
      board.delete(threadId)
      this.reshow(projectId)
      return
    }
    const row = threadRowOf(threadId, folded, await this.api.sessions.status(threadId))
    const previous = board.get(threadId)
    board.set(threadId, row)
    this.reshow(projectId)
    if (mode === 'quiet' || previous?.status === row.status) return
    this.api.signals.emit('threads.status', { projectId, threadId, status: row.status, ...(row.reason === undefined ? {} : { reason: row.reason }) })
    if (mode === 'announce-and-wake' && row.status === 'blocked' && this.options.wakeLeadOnBlocked()) await this.wake(projectId, row)
  }

  private async wake(projectId: string, row: ThreadRow): Promise<void> {
    const label = row.title === null ? `${shortName(row.ordinal)} ` : `${shortName(row.ordinal)}(${row.title})`
    try {
      await this.api.sessions.send(projectId, `线程 ${label}卡住:${row.reason ?? '没写原因'}`)
    } catch (err) {
      this.api.log.warn('threads wake failed', { projectId, threadId: row.id, err })
    }
  }

  private reshow(projectId: string): void {
    if (!this.loaded.has(projectId)) return
    const text = renderBoard([...this.boardOf(projectId).values()], this.api.clock.now())
    if (this.shown.has(projectId) && this.shown.get(projectId) === text) return
    this.shown.set(projectId, text)
    this.api.environment.invalidate(projectId)
  }

  private async placeOf(sessionId: string): Promise<SessionPlace | null> {
    const known = this.places.get(sessionId)
    if (known !== undefined) return known
    const folded = await this.api.sessions.get(sessionId).catch((err: unknown) => {
      this.api.log.warn('threads session lookup failed', { sessionId, err })
      return null
    })
    if (folded === null) return null
    const place: SessionPlace = { kind: folded.meta.kind, parentSessionId: folded.meta.parentSessionId ?? null }
    this.places.set(sessionId, place)
    return place
  }

  private boardOf(projectId: string): Map<string, ThreadRow> {
    const existing = this.boards.get(projectId)
    if (existing !== undefined) return existing
    const created = new Map<string, ThreadRow>()
    this.boards.set(projectId, created)
    return created
  }
}
