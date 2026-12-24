import type { Query } from './kernel'


export type UsageRangeDays = 7 | 30 | 90

export const USAGE_RANGES: readonly UsageRangeDays[] = [7, 30, 90]

export interface UsageTotals {
  readonly requests: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cachedInputTokens: number
  readonly reasoningTokens: number
  readonly usd: number
  readonly unpriced: number
}

export interface UsageRow extends UsageTotals {
  readonly key: string
  readonly label: string
}

export interface UsageView {
  readonly from: string
  readonly to: string
  readonly days: readonly UsageRow[]
  readonly byProvider: readonly UsageRow[]
  readonly byModel: readonly UsageRow[]
  readonly total: UsageTotals
}

export interface UsageBackend {
  report(days: UsageRangeDays): Query<UsageView>
}

export function tokensOf(totals: UsageTotals): number {
  return totals.inputTokens + totals.outputTokens
}

export function cacheHitPctOfTokens(totals: Pick<UsageTotals, 'inputTokens' | 'cachedInputTokens'>): number | null {
  return totals.inputTokens > 0 ? Math.round((totals.cachedInputTokens / totals.inputTokens) * 1000) / 10 : null
}
