import { z } from 'zod'
import { CronParseError, isValidTimezone, parseCron, type CronSchedule } from './timer-cron.js'

export const TIMER_SETTINGS_VERSION = 1

export const timerSettingsSchema = z.object({
  timers: z.array(z.object({ id: z.string().min(1), cron: z.string(), timezone: z.string().min(1).optional() })).default([]),
})

export type TimerEntry = z.infer<typeof timerSettingsSchema>['timers'][number]

export interface TimerSettings extends Record<string, unknown> {
  readonly timers: readonly TimerEntry[]
}

export interface TimerPlan {
  readonly id: string
  readonly cron: string
  readonly timezone: string | null
  readonly schedule: CronSchedule | null
  readonly problems: readonly string[]
}

function parseOrProblem(cron: string): { readonly schedule: CronSchedule } | { readonly problem: string } {
  try {
    return { schedule: parseCron(cron) }
  } catch (err) {
    if (err instanceof CronParseError) return { problem: `cron 解析不了:${err.message}` }
    throw err
  }
}

export function planTimers(entries: readonly TimerEntry[]): TimerPlan[] {
  const seen = new Set<string>()
  return entries.map((entry) => {
    const timezone = entry.timezone ?? null
    const problems: string[] = []
    if (seen.has(entry.id)) problems.push(`id ${entry.id} 与前面一条重复`)
    seen.add(entry.id)
    const parsed = parseOrProblem(entry.cron)
    if ('problem' in parsed) problems.push(parsed.problem)
    if (timezone !== null && !isValidTimezone(timezone)) problems.push(`时区不认识:${timezone}`)
    return { id: entry.id, cron: entry.cron, timezone, schedule: problems.length === 0 && 'schedule' in parsed ? parsed.schedule : null, problems }
  })
}
