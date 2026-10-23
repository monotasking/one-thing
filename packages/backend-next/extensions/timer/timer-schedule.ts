import { z } from 'zod'
import type { SealedInboxRecord } from '@onething/contract/inbox-records'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import type { TimerCard } from '@onething/contract/timer'
import type { ExtensionApi, InboxSource } from '@onething/backend-next/extension'
import { latestCronAt, nextCronAt, type CronSchedule } from './timer-cron.js'
import type { TimerPlan } from './timer-settings.js'

export const TIMER_FIRED_KIND = 'fired'

const NEVER_DUE_PROBLEM = '一年内不会到点'

const MAX_WAIT_MS = 24 * 60 * 60 * 1000

export const firedPayloadSchema = z.object({ timerId: z.string(), scheduledAt: z.number(), spaceId: z.string().default(DEFAULT_SPACE_ID) })

const missedPayloadSchema = z.object({ timerId: z.string(), spaceId: z.string().default(DEFAULT_SPACE_ID) })

type FiredPayload = z.output<typeof firedPayloadSchema>

export interface MissedTimer {
  readonly timerId: string
  readonly dueAt: number
}

export function timerSlotKey(spaceId: string, timerId: string): string {
  return `${spaceId}/${timerId}`
}

export function timerSlot(spaceId: string, timerId: string, at: number): string {
  return `${timerSlotKey(spaceId, timerId)}@${at}`
}

interface ScheduledTimer {
  readonly id: string
  readonly schedule: CronSchedule
  readonly timezone: string | null
}

interface ArmedTimer {
  readonly at: number
  readonly cancel: () => void
}

export function missedOnStart(plans: readonly TimerPlan[], records: readonly SealedInboxRecord[], source: string, now: number, spaceId: string): MissedTimer[] {
  const lastFired = new Map<string, number>()
  const noted = new Set<string>()
  for (const record of records) {
    if (record.type === 'event/received' && record.data.source === source && record.data.kind === TIMER_FIRED_KIND) {
      const payload = firedPayloadSchema.safeParse(record.data.payload)
      if (!payload.success || payload.data.spaceId !== spaceId) continue
      const previous = lastFired.get(payload.data.timerId)
      if (previous === undefined || payload.data.scheduledAt > previous) lastFired.set(payload.data.timerId, payload.data.scheduledAt)
    }
    if (record.type === 'event/missed' && record.data.source === source && record.data.kind === TIMER_FIRED_KIND) {
      const payload = missedPayloadSchema.safeParse(record.data.payload)
      if (payload.success && payload.data.spaceId === spaceId) noted.add(timerSlot(spaceId, payload.data.timerId, record.data.dueAt))
    }
  }
  const missed: MissedTimer[] = []
  for (const plan of plans) {
    const last = lastFired.get(plan.id)
    if (plan.schedule === null || last === undefined) continue
    const dueAt = latestCronAt(plan.schedule, { after: last, until: now }, plan.timezone)
    if (dueAt === null || noted.has(timerSlot(spaceId, plan.id, dueAt))) continue
    noted.add(timerSlot(spaceId, plan.id, dueAt))
    missed.push({ timerId: plan.id, dueAt })
  }
  return missed
}


export class TimerSchedule {
  private plans: readonly TimerPlan[] = []
  private readonly armed = new Map<string, ArmedTimer>()

  constructor(private readonly api: ExtensionApi, private readonly source: InboxSource, readonly spaceId: string) {}

  replace(plans: readonly TimerPlan[]): void {
    this.stop()
    this.plans = plans
    const now = this.api.clock.now()
    for (const plan of plans) {
      if (plan.schedule === null) {
        this.api.log.warn('timer skipped', { spaceId: this.spaceId, timerId: plan.id, problems: plan.problems })
        continue
      }
      this.arm({ id: plan.id, schedule: plan.schedule, timezone: plan.timezone }, now)
    }
  }

  stop(): void {
    for (const armed of this.armed.values()) armed.cancel()
    this.armed.clear()
  }

  planOf(timerId: string): TimerPlan | null {
    return this.plans.find((plan) => plan.id === timerId && plan.schedule !== null) ?? null
  }

  cards(lastJobIds: ReadonlyMap<string, string>): TimerCard[] {
    const lastJobOf = (timerId: string): string | null => lastJobIds.get(timerSlotKey(this.spaceId, timerId)) ?? null
    return this.plans.map((plan) => {
      const nextAt = plan.schedule === null ? null : this.armed.get(plan.id)?.at ?? null
      const problems = plan.schedule !== null && nextAt === null ? [...plan.problems, NEVER_DUE_PROBLEM] : [...plan.problems]
      return { id: plan.id, cron: plan.cron, timezone: plan.timezone, nextAt, problems, workflow: plan.workflow !== null, lastJobId: lastJobOf(plan.id) }
    })
  }

  private arm(timer: ScheduledTimer, after: number): void {
    const at = nextCronAt(timer.schedule, after, timer.timezone)
    if (at === null) {
      this.armed.delete(timer.id)
      this.api.log.warn('timer never due within a year', { spaceId: this.spaceId, timerId: timer.id })
      return
    }
    this.wait(timer, at)
  }

  private wait(timer: ScheduledTimer, at: number): void {
    const cancel = this.api.clock.setTimeout(() => {
      if (this.api.clock.now() < at) {
        this.wait(timer, at)
        return
      }
      this.fire(timer, at)
    }, Math.min(at - this.api.clock.now(), MAX_WAIT_MS))
    this.armed.set(timer.id, { at, cancel })
  }

  private fire(timer: ScheduledTimer, at: number): void {
    const now = this.api.clock.now()
    const payload: FiredPayload = { timerId: timer.id, scheduledAt: at, spaceId: this.spaceId }
    this.record(this.source.receive(TIMER_FIRED_KIND, payload, { dedupeKey: timerSlot(this.spaceId, timer.id, at) }), timer.id, at)
    const skipped = latestCronAt(timer.schedule, { after: at, until: now }, timer.timezone)
    if (skipped !== null) this.record(this.source.missed(TIMER_FIRED_KIND, skipped, { timerId: timer.id, spaceId: this.spaceId }), timer.id, skipped)
    this.arm(timer, Math.max(at, now))
  }

  private record(write: Promise<unknown>, timerId: string, at: number): void {
    write.catch((err: unknown) => { this.api.log.warn('timer event not recorded', { spaceId: this.spaceId, timerId, at, err }) })
  }
}
