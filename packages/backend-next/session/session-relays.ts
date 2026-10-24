import { foldAll, type FoldedAssistantMessage, type FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { Logger } from '@onething/backend-next/logging'
import type { Storage } from '@onething/backend-next/storage'
import type { SessionIndexRow } from './session-index.js'
import { relayTargetsOf, replyNoticeOf, type NoticeDraft, type NoticeTarget } from './session-notices.js'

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
  readonly post: (to: NoticeTarget, notice: NoticeDraft) => Promise<void>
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
    const run = assistantOf(state, record.data.runId)
    const notice = run === null ? null : replyNoticeOf(sessionId, run)
    if (run === null || notice === null) continue
    for (const to of relayTargetsOf(sessionId, run.origin, state.meta.parentSessionId)) {
      if (!deps.reachable(to.sessionId)) continue
      try {
        await deps.post(to, notice)
      } catch (err) {
        complete = false
        deps.log.warn('reply notice not recovered', { sessionId, runId: run.id, to: to.sessionId, err })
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

function assistantOf(state: FoldedSession, runId: string): FoldedAssistantMessage | null {
  return state.messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant' && m.id === runId) ?? null
}
