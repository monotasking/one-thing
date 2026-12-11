import type { Mutation, Query } from './kernel'


export interface TimerEntry {
  readonly id: string
  readonly cron: string
  readonly timezone?: string
  readonly workflow?: unknown
  readonly input?: Readonly<Record<string, unknown>>
}

export interface TimerView {
  readonly id: string
  readonly cron: string
  readonly timezone: string | null
  readonly nextAt: number | null
  readonly problems: readonly string[]
  readonly workflowTitle: string | null
}

export interface TimersBackend {
  timers(spaceId: string): Query<readonly TimerView[]>
  readonly save: Mutation<{ readonly spaceId: string; readonly entries: readonly TimerEntry[] }, void>
  entries(spaceId: string): Promise<readonly TimerEntry[]>
}
