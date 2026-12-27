import { projectedFailedRunOf, projectedSenderOf, type ProjectedFailedRun, type ProjectedMessage } from '../data/chat-view-types'
import type { RunBooking } from '../data/run-resume'
import type { RunFault } from '../data/run-fault'
import type { SidebarThreadRow } from '../data/sessions-sidebar'

export interface RunNotice {
  readonly key: string
  readonly fault: RunFault
  readonly here: boolean
  readonly threads: readonly string[]
  readonly sessionIds: readonly string[]
  readonly runIds: readonly string[]
}

export interface RunNoticeInput {
  readonly sessionId: string
  readonly own: ProjectedFailedRun | null
  readonly since: number
  readonly rows: ReadonlyMap<string, SidebarThreadRow> | undefined
  readonly bookings: readonly RunBooking[]
  readonly closed: readonly string[]
}

interface Stopped {
  readonly sessionId: string
  readonly runId: string
  readonly fault: RunFault
  readonly thread: string | null
}

export function lastFailedRun(messages: readonly ProjectedMessage[]): ProjectedFailedRun | null {
  const last = messages.at(-1)
  return last?.role === 'assistant' && last.isStreaming !== true ? (projectedFailedRunOf(last) ?? null) : null
}

export function lastSaidAt(messages: readonly ProjectedMessage[]): number {
  return messages.findLast((message) => message.role === 'user' && projectedSenderOf(message) === undefined)?.timestamp ?? 0
}

function laterOf(a: number | null, b: number | null): number | null {
  return a === null || b === null ? (a ?? b) : Math.max(a, b)
}

export function runNotices({ sessionId, own, since, rows, bookings, closed }: RunNoticeInput): RunNotice[] {
  const stopped: Stopped[] = []
  if (own !== null) stopped.push({ sessionId, runId: own.runId, fault: own.fault, thread: null })
  for (const { id, title, ordinal, status, ending } of rows?.values() ?? []) {
    if (status !== 'failed' || ending?.fault == null || ending.runId === null || (ending.fault.at ?? 0) < since) continue
    stopped.push({ sessionId: id, runId: ending.runId, fault: ending.fault, thread: title ?? `T${ordinal}` })
  }

  const notices = new Map<string, RunNotice>()
  for (const { sessionId: id, runId, fault, thread } of stopped) {
    if (closed.includes(runId) || bookings.some((booking) => booking.sessionId === id)) continue
    const key = `${fault.kind}:${fault.providerId ?? ''}`
    const same = notices.get(key)
    notices.set(key, {
      key,
      fault: same === undefined ? fault : { ...same.fault, resetsAt: laterOf(same.fault.resetsAt, fault.resetsAt) },
      here: same?.here === true || thread === null,
      threads: [...(same?.threads ?? []), ...(thread === null ? [] : [thread])],
      sessionIds: [...(same?.sessionIds ?? []), id],
      runIds: [...(same?.runIds ?? []), runId],
    })
  }
  return [...notices.values()]
}

export type RunNoticeAct = 'resume' | 'book' | 'swap' | 'compact' | 'key'

export interface RunNoticeActs {
  readonly main: RunNoticeAct
  readonly other: RunNoticeAct
}

export function runNoticeActs({ kind, resetsAt }: RunFault, now: number): RunNoticeActs {
  switch (kind) {
    case 'quota':
      return { main: resetsAt !== null && resetsAt > now ? 'book' : 'resume', other: 'swap' }
    case 'balance':
    case 'model':
    case 'refused':
      return { main: 'swap', other: 'resume' }
    case 'key':
      return { main: 'key', other: 'swap' }
    case 'context':
      return { main: 'compact', other: 'swap' }
    default:
      return { main: 'resume', other: 'swap' }
  }
}

export interface PendingBooking {
  readonly at: number
  readonly sessionIds: readonly string[]
}

export function bookingOf(sessionId: string, rows: ReadonlyMap<string, SidebarThreadRow> | undefined, bookings: readonly RunBooking[]): PendingBooking | null {
  const own = bookings.filter((booking) => booking.sessionId === sessionId || rows?.has(booking.sessionId) === true)
  return own.length === 0 ? null : { at: Math.min(...own.map(({ at }) => at)), sessionIds: own.map((booking) => booking.sessionId) }
}
