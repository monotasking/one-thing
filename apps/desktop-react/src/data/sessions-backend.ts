import type { SessionSummary } from '../expose/types'
import type { CreateSessionOutcome, WorkdirOutcome } from './sessions-source'

export interface SessionsBackend {
  fetchSessions: () => Promise<SessionSummary[]>
  listen: (target: SessionsPushTarget) => Promise<() => void>
  create: (input: {
    spaceId: string
    projectId: string | null
    sessionKind?: 'project'
  }) => Promise<CreateSessionOutcome>
  setWorkdir: (sessionId: string, workdir: string) => Promise<WorkdirOutcome>
  readonly workdirCanBeAddedLater: boolean
}

export interface SessionsPushTarget {
  ledger: () => readonly SessionSummary[]
  scheduleRefresh: () => void
  patchLedger: (next: (all: readonly SessionSummary[]) => readonly SessionSummary[]) => void
  invalidateMessages: (sessionId: string) => void
  invalidateMarkers: (sessionId: string) => void
  invalidateChapters: (sessionId: string) => void
  removeSessions: (gone: ReadonlySet<string>) => void
}
