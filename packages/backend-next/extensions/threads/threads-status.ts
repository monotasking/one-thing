import { z } from 'zod'
import type { SessionStatus } from '@onething/contract/session'
import type { FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ThreadRow, ThreadStatus } from '@onething/contract/threads'
import { ordinalOf } from './threads-board.js'

export const THREAD_STATUS_RECORD = 'ext/threads/status'

const declarationDataSchema = z.object({
  state: z.enum(['blocked', 'completed', 'reopened']),
  reason: z.string().optional(),
  summary: z.string().optional(),
  by: z.enum(['agent', 'user']),
})

export type ThreadDeclarationData = z.infer<typeof declarationDataSchema>

export interface ThreadDeclaration extends ThreadDeclarationData {
  readonly seq: number
  readonly time: number
}

export interface ThreadFacts {
  readonly status: SessionStatus
  readonly declaration: ThreadDeclaration | null
  readonly lastUserSeq: number | null
  readonly lastRunError: string | null
}

export interface ThreadVerdict {
  readonly status: ThreadStatus
  readonly reason?: string
  readonly summary?: string
  readonly since: number | null
}

export function judgeThread(facts: ThreadFacts): ThreadVerdict {
  if (facts.status.pendingPermissions > 0) return { status: 'waiting-approval', since: null }
  if (facts.status.running) return { status: 'running', since: null }
  const declaration = standingDeclaration(facts)
  if (declaration?.state === 'blocked') return { status: 'blocked', ...(declaration.reason === undefined ? {} : { reason: declaration.reason }), since: declaration.time }
  if (declaration?.state === 'completed') return { status: 'completed', ...(declaration.summary === undefined ? {} : { summary: declaration.summary }), since: declaration.time }
  if (facts.status.lastRunOutcome === 'failed') return { status: 'failed', ...(facts.lastRunError === null ? {} : { reason: facts.lastRunError }), since: null }
  return { status: 'idle', since: null }
}

function standingDeclaration(facts: ThreadFacts): ThreadDeclaration | null {
  const { declaration, lastUserSeq } = facts
  if (declaration === null || declaration.state === 'reopened') return null
  if (lastUserSeq !== null && declaration.seq < lastUserSeq) return null
  return declaration
}

function declarationOf(record: SealedSessionRecord): ThreadDeclaration | null {
  if (record.type !== THREAD_STATUS_RECORD) return null
  const parsed = declarationDataSchema.safeParse(record.data)
  return parsed.success ? { ...parsed.data, seq: record.seq, time: record.time } : null
}

export function factsOf(folded: FoldedSession, status: SessionStatus): ThreadFacts {
  const ownRecords = folded.ext.threads
  const declarations = (Array.isArray(ownRecords) ? ownRecords as SealedSessionRecord[] : []).map(declarationOf).filter((d): d is ThreadDeclaration => d !== null)
  const lastUser = lastOf(folded.messages, (message) => message.role === 'user' && !message.deleted)
  const lastAssistant = lastOf(folded.messages, (message) => message.role === 'assistant')
  return {
    status,
    declaration: declarations.at(-1) ?? null,
    lastUserSeq: lastUser?.seq ?? null,
    lastRunError: lastAssistant?.role === 'assistant' ? lastAssistant.error?.message ?? null : null,
  }
}

export function threadRowOf(threadId: string, folded: FoldedSession, status: SessionStatus): ThreadRow {
  const verdict = judgeThread(factsOf(folded, status))
  return {
    id: threadId,
    ordinal: ordinalOf(folded.meta.ordinal),
    title: folded.meta.title,
    status: verdict.status,
    ...(verdict.reason === undefined ? {} : { reason: verdict.reason }),
    ...(verdict.summary === undefined ? {} : { summary: verdict.summary }),
    since: verdict.since,
    lastRunOutcome: status.lastRunOutcome,
  }
}

function lastOf<T>(items: readonly T[], test: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (test(items[i])) return items[i]
  return undefined
}
