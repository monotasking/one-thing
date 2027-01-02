import { z } from 'zod'
import { runResumeBookingSchema, type RunResumeBooking } from '@onething/contract/run-resume'
import type { FoldedAssistantMessage, FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ExtensionApi } from '@onething/backend-next/extension'

const FILE = 'bookings.json'
const TEXT_FILE = 'run-resume.md'
const CHECK_EVERY_MS = 60_000
const fileSchema = z.object({ bookings: z.array(runResumeBookingSchema) })

export function failedRunOf(fold: FoldedSession): string | null {
  const run = fold.messages.filter((message): message is FoldedAssistantMessage => message.role === 'assistant' && message.branchId === fold.currentBranchId).at(-1)
  return run?.status === 'failed' ? run.id : null
}

export function endsBooking(record: SealedSessionRecord): boolean {
  switch (record.type) {
    case 'message/user':
    case 'run/start':
    case 'session/deleted':
      return true
    case 'session/archived':
      return record.data.archived
    case 'session/configured':
      return 'model' in (record.data.set ?? {})
    default:
      return false
  }
}

export class RunResumeBookings {
  private readonly bookings = new Map<string, RunResumeBooking>()
  private saving: Promise<void> = Promise.resolve()
  private disarm: () => void = () => undefined
  private closed = false

  private constructor(private readonly api: ExtensionApi) {}

  static async open(api: ExtensionApi): Promise<RunResumeBookings> {
    const opened = new RunResumeBookings(api)
    const saved = fileSchema.safeParse(await api.storage.readJson('truth', FILE).catch((err: unknown) => {
      api.log.warn('bookings unreadable', { err })
      return null
    }))
    for (const booking of saved.success ? saved.data.bookings : []) opened.bookings.set(booking.sessionId, booking)
    opened.arm()
    return opened
  }

  list(): RunResumeBooking[] {
    return [...this.bookings.values()]
  }

  async book(sessionIds: readonly string[], at: number): Promise<RunResumeBooking[]> {
    const booked: RunResumeBooking[] = []
    for (const sessionId of new Set(sessionIds)) {
      const runId = failedRunOf(await this.api.sessions.get(sessionId))
      if (runId !== null) booked.push({ sessionId, runId, at })
    }
    for (const booking of booked) this.bookings.set(booking.sessionId, booking)
    if (booked.length > 0) await this.changed()
    return booked
  }

  async cancel(sessionIds: readonly string[]): Promise<string[]> {
    const cancelled = [...new Set(sessionIds)].filter((sessionId) => this.bookings.delete(sessionId))
    if (cancelled.length > 0) await this.changed()
    return cancelled
  }

  async resume(sessionIds: readonly string[]): Promise<string[]> {
    await this.cancel(sessionIds)
    const stopped = (await Promise.all([...new Set(sessionIds)].map((sessionId) => this.api.sessions.get(sessionId)))).filter((fold) => failedRunOf(fold) !== null)
    for (const { meta } of stopped) await this.say(meta.id, stopped.some((other) => other.meta.parentSessionId === meta.id))
    return stopped.map(({ meta }) => meta.id)
  }

  private async say(sessionId: string, withThreads: boolean): Promise<void> {
    const sections = withThreads ? ['continue', 'threads'] : ['continue']
    await this.api.sessions.send(sessionId, sections.map((name) => this.api.texts.section(TEXT_FILE, name)).join('\n'))
  }

  async close(): Promise<void> {
    this.closed = true
    this.disarm()
    await this.saving
  }

  private async changed(): Promise<void> {
    const bookings = this.list()
    this.arm()
    this.api.signals.emit('run-resume.changed', { bookings })
    this.saving = this.saving.then(() => this.api.storage.writeJson('truth', FILE, { bookings })).catch((err: unknown) => this.api.log.warn('bookings not saved', { err }))
    await this.saving
  }

  private arm(): void {
    this.disarm()
    if (this.closed || this.bookings.size === 0) return
    const wait = Math.min(...this.list().map(({ at }) => at)) - this.api.clock.now()
    this.disarm = this.api.clock.setTimeout(() => void this.fireDue(), Math.min(Math.max(wait, 0), CHECK_EVERY_MS))
  }

  private async fireDue(): Promise<void> {
    const due = this.list().filter(({ at }) => at <= this.api.clock.now())
    if (due.length === 0) return this.arm()
    await this.cancel(due.map(({ sessionId }) => sessionId))
    const stopped: FoldedSession[] = []
    for (const { sessionId, runId } of due) {
      const fold = await this.api.sessions.get(sessionId).catch((err: unknown) => this.unresumed(sessionId, err))
      if (fold !== null && failedRunOf(fold) === runId) stopped.push(fold)
    }
    for (const { meta } of stopped) await this.say(meta.id, stopped.some((other) => other.meta.parentSessionId === meta.id)).catch((err: unknown) => this.unresumed(meta.id, err))
  }

  private unresumed(sessionId: string, err: unknown): null {
    this.api.log.warn('booked resume failed', { sessionId, err })
    return null
  }
}
