import { foldAll, type FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord, SessionOrigin } from '@onething/contract/session-records'
import type { Logger } from '@onething/backend-next/logging'
import type { Storage } from '@onething/backend-next/storage'
import type { FileNotice } from '@onething/backend-next/toolkit'
import type { SessionIndexRow } from './session-index.js'
import { filePostsOf, permissionPostsOf, replyPostsOf, type NoticeBoard, type NoticePost } from './session-notices.js'

const RELAYED_VERSION = 1

interface RelayedFile {
  readonly version: number
  readonly through: Readonly<Record<string, number>>
}

export interface ReplyRecoveryDeps {
  readonly storage: Storage
  readonly log: Logger
  readonly rows: () => readonly SessionIndexRow[]
  readonly records: (sessionId: string) => Promise<readonly SealedSessionRecord[]>
  readonly reachable: (sessionId: string) => boolean
  readonly board: NoticeBoard
}

export interface SessionRelaysDeps {
  readonly sessionId: string
  readonly state: () => FoldedSession
  readonly board: NoticeBoard
  readonly log: Logger
}

export class SessionRelays {
  private readonly posting = new Set<Promise<void>>()

  constructor(private readonly deps: SessionRelaysDeps) {}

  onAppended(record: SealedSessionRecord): void {
    const { sessionId, state } = this.deps
    if (record.type === 'run/end' || record.type === 'run/rejected') this.postAll(replyPostsOf(sessionId, state(), record.data.runId))
    if (record.type === 'permission/asked') this.postAll(permissionPostsOf(sessionId, state(), record.data))
  }

  async file(origin: SessionOrigin, runId: string, file: FileNotice): Promise<void> {
    for (const { to, notice } of filePostsOf(this.deps.sessionId, this.deps.state(), origin, runId, file)) await this.deps.board.postNotice(to, notice)
  }

  async settled(): Promise<void> {
    await Promise.all(this.posting)
  }

  private postAll(posts: readonly NoticePost[]): void {
    for (const { to, notice } of posts) {
      const posting: Promise<void> = this.deps.board.postNotice(to, notice)
        .catch((err: unknown) => { this.deps.log.warn('notice relay failed', { sessionId: this.deps.sessionId, to: to.sessionId, kind: notice.kind, err }) })
        .finally(() => { this.posting.delete(posting) })
      this.posting.add(posting)
    }
  }
}

export async function recoverReplyNotices(deps: ReplyRecoveryDeps): Promise<void> {
  const file = deps.storage.pathOf('sessions-relayed.json')
  const marks = await readMarks(deps, file)
  const through: Record<string, number> = {}
  let scanned = 0
  for (const row of deps.rows()) {
    if (row.meta.deleted) continue
    const mark = marks === null ? row.lastSeq : marks[row.meta.id] ?? 0
    if (row.lastSeq <= mark) {
      through[row.meta.id] = mark
      continue
    }
    scanned += 1
    through[row.meta.id] = await replayEnds(deps, row.meta.id, mark)
  }
  await deps.storage.writeJson(file, { version: RELAYED_VERSION, through } satisfies RelayedFile)
  if (scanned > 0) deps.log.info('reply notices checked after start', { sessions: scanned })
}

async function replayEnds(deps: ReplyRecoveryDeps, sessionId: string, mark: number): Promise<number> {
  const records = await deps.records(sessionId)
  const state = foldAll(sessionId, records)
  let complete = true
  for (const record of records) {
    if (record.seq <= mark || (record.type !== 'run/end' && record.type !== 'run/rejected')) continue
    for (const { to, notice } of replyPostsOf(sessionId, state, record.data.runId)) {
      if (!deps.reachable(to.sessionId)) continue
      try {
        await deps.board.postNotice(to, notice)
      } catch (err) {
        complete = false
        deps.log.warn('reply notice not recovered', { sessionId, runId: record.data.runId, to: to.sessionId, err })
      }
    }
  }
  return complete ? records.at(-1)?.seq ?? mark : mark
}

async function readMarks(deps: ReplyRecoveryDeps, file: string): Promise<Readonly<Record<string, number>> | null> {
  try {
    const parsed = await deps.storage.readJson<RelayedFile>(file)
    if (parsed !== null && parsed.version === RELAYED_VERSION) return parsed.through
    deps.log.info('relayed marks start from the ledgers as they are now', { file, found: parsed === null ? 'none' : 'other-version' })
    return null
  } catch (err) {
    deps.log.warn('relayed marks unreadable, starting from the ledgers as they are now', { file, err })
    return null
  }
}
