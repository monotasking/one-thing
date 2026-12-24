import { z } from 'zod'
import type { InboxEventReceived, SealedInboxRecord } from '@onething/contract/inbox-records'
import type { ExtensionApi, ExtensionStorageSpace } from '@onething/backend-next/extension'
import { TIMER_FIRED_KIND, firedPayloadSchema, timerSlot } from './timer-schedule.js'
import type { TimerPlan } from './timer-settings.js'

export const TIMER_JOBS_FILE = 'jobs.json'

const jobsFileSchema = z.object({
  since: z.number().int().nonnegative(),
  throughSeq: z.number().int().nonnegative(),
  lastJobIds: z.record(z.string(), z.string()),
})

type JobsFile = z.infer<typeof jobsFileSchema>

type FiredRecord = SealedInboxRecord & InboxEventReceived

export function isFiredFrom(record: SealedInboxRecord, source: string): record is FiredRecord {
  return record.type === 'event/received' && record.data.source === source && record.data.kind === TIMER_FIRED_KIND
}

export function firedSpaceOf(record: FiredRecord): string | null {
  const payload = firedPayloadSchema.safeParse(record.data.payload)
  return payload.success ? payload.data.spaceId : null
}

export type TimerPlanOf = (timerId: string) => TimerPlan | null

export interface TimerJobsSpace {
  readonly spaceId: string
  readonly storage: ExtensionStorageSpace
}

export function timerJobTitle(timerId: string, scheduledAt: number): string {
  return `定时 ${timerId} @ ${new Date(scheduledAt).toISOString()}`
}

async function readJobsFile(storage: ExtensionStorageSpace): Promise<JobsFile | null> {
  try {
    const parsed = jobsFileSchema.safeParse(await storage.readJson('derived', TIMER_JOBS_FILE))
    return parsed.success ? parsed.data : null
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

export class TimerJobs {
  private queue: Promise<void> = Promise.resolve()
  private closed = false

  private constructor(
    private readonly api: ExtensionApi,
    private readonly source: string,
    private readonly space: TimerJobsSpace,
    private readonly planOf: TimerPlanOf,
    readonly since: number,
    private throughSeq: number,
    private readonly lastJobs: Map<string, string>,
  ) {}

  static async open(api: ExtensionApi, source: string, space: TimerJobsSpace, planOf: TimerPlanOf): Promise<TimerJobs> {
    const saved = await readJobsFile(space.storage)
    if (saved !== null) return new TimerJobs(api, source, space, planOf, saved.since, saved.throughSeq, new Map(Object.entries(saved.lastJobIds)))
    const records = await api.inbox.read()
    const latest = records.at(-1)?.seq ?? 0
    if (records.some((record) => isFiredFrom(record, source) && firedSpaceOf(record) === space.spaceId)) api.log.warn('timer job cursor missing, earlier fired not replayed', { spaceId: space.spaceId, throughSeq: latest })
    const jobs = new TimerJobs(api, source, space, planOf, latest, latest, new Map())
    await jobs.save()
    return jobs
  }

  lastJobIds(): ReadonlyMap<string, string> {
    return this.lastJobs
  }

  drain(): Promise<void> {
    if (this.closed) return this.queue
    this.queue = this.queue.then(() => this.startPending()).catch((err: unknown) => { this.api.log.warn('timer jobs drain failed', { spaceId: this.space.spaceId, err }) })
    return this.queue
  }

  close(): Promise<void> {
    this.closed = true
    return this.queue
  }

  private async startPending(): Promise<void> {
    for (const record of await this.api.inbox.read({ after: this.throughSeq })) {
      if (this.closed) return
      if (!isFiredFrom(record, this.source) || firedSpaceOf(record) !== this.space.spaceId) continue
      await this.startFor(record)
      this.throughSeq = record.seq
      await this.save()
    }
  }

  private async startFor(record: FiredRecord): Promise<void> {
    const payload = firedPayloadSchema.safeParse(record.data.payload)
    if (!payload.success) {
      this.api.log.warn('timer fired payload unreadable', { seq: record.seq })
      return
    }
    const { timerId, scheduledAt, spaceId, manual } = payload.data
    const plan = this.planOf(timerId)
    if (plan === null || (plan.paused && manual !== true)) return
    if (plan.message !== null) await this.sendMessage(plan.message, { timerId, scheduledAt, seq: record.seq })
    if (plan.workflow === null) return
    try {
      const job = await this.api.jobs.start(plan.workflow, { ...plan.input, timerId, scheduledAt }, { spaceId, title: timerJobTitle(timerId, scheduledAt), dedupeKey: timerSlot(spaceId, timerId, scheduledAt) })
      this.lastJobs.set(timerId, job.id)
    } catch (err) {
      this.api.log.warn('timer job not started', { spaceId, timerId, scheduledAt, seq: record.seq, err })
    }
  }

  private async sendMessage(message: NonNullable<TimerPlan['message']>, fired: { readonly timerId: string; readonly scheduledAt: number; readonly seq: number }): Promise<void> {
    try {
      await this.api.sessions.send(message.sessionId, message.text)
    } catch (err) {
      this.api.log.warn('timer message not sent', { spaceId: this.space.spaceId, sessionId: message.sessionId, ...fired, err })
    }
  }

  private async save(): Promise<void> {
    const file: JobsFile = { since: this.since, throughSeq: this.throughSeq, lastJobIds: Object.fromEntries(this.lastJobs) }
    await this.space.storage.writeJson('derived', TIMER_JOBS_FILE, file)
  }
}
