import { z } from 'zod'
import { workflowSchema } from '@onething/contract/job'
import type { Workflow } from '@onething/contract/job-records'
import { timerMessageSchema, timerProposalRefSchema, type TimerCard } from '@onething/contract/timer'
import { CronParseError, isValidTimezone, parseCron, type CronSchedule } from './timer-cron.js'

export const TIMER_SETTINGS_VERSION = 1

export const timerSettingsSchema = z.object({
  timers: z.array(z.object({
    id: z.string().min(1),
    cron: z.string(),
    timezone: z.string().min(1).optional(),
    workflow: workflowSchema.optional(),
    input: z.record(z.string(), z.unknown()).optional(),
    message: timerMessageSchema.optional(),
    proposal: timerProposalRefSchema.optional(),
    paused: z.boolean().optional(),
    activeFrom: z.number().optional(),
  })).default([]),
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
  readonly workflow: Workflow | null
  readonly input: Readonly<Record<string, unknown>>
  readonly message: TimerCard['message']
  readonly proposal: TimerCard['proposal']
  readonly paused: boolean
  readonly activeFrom: number | null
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
    return {
      id: entry.id,
      cron: entry.cron,
      timezone,
      schedule: problems.length === 0 && 'schedule' in parsed ? parsed.schedule : null,
      problems,
      workflow: entry.workflow ?? null,
      input: entry.input ?? {},
      message: entry.message ?? null,
      proposal: entry.proposal ?? null,
      paused: entry.paused === true,
      activeFrom: entry.activeFrom ?? null,
    }
  })
}
