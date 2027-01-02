import { projectedFailedRunOf, projectedSenderOf, type ProjectedFailedRun, type ProjectedMessage } from '../data/chat-view-types'
import type { RunBooking } from '../data/run-resume'
import type { RunFault } from '../data/run-fault'
import type { SidebarThreadRow } from '../data/sessions-sidebar'

export interface RunNotice {
  readonly fault: RunFault
  readonly runId: string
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

export function runNotice({ sessionId, own, since, rows, bookings, closed }: RunNoticeInput): RunNotice | null {
  const booked = (id: string) => bookings.some((booking) => booking.sessionId === id)
  if (own === null || closed.includes(own.runId) || booked(sessionId)) return null
  const { runId, fault } = own
  const together = [...(rows?.values() ?? [])].flatMap(({ id, status, ending }) => {
    const same = ending?.fault?.kind === fault.kind && ending.fault.providerId === fault.providerId
    return status === 'failed' && same && ending.runId !== null && (ending.fault.at ?? 0) >= since && !booked(id) ? [{ id, runId: ending.runId, fault: ending.fault }] : []
  })
  return {
    fault: { ...fault, resetsAt: together.reduce((at, one) => laterOf(at, one.fault.resetsAt), fault.resetsAt) },
    runId,
    sessionIds: [sessionId, ...together.map((one) => one.id)],
    runIds: [runId, ...together.map((one) => one.runId)],
  }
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
  const own = bookings.find((booking) => booking.sessionId === sessionId)
  if (own === undefined) return null
  const together = bookings.filter((booking) => booking.at === own.at && rows?.has(booking.sessionId) === true)
  return { at: own.at, sessionIds: [sessionId, ...together.map((booking) => booking.sessionId)] }
}
