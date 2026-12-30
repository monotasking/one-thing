import type { CostUsage, CostUsageGrouping, CostUsageRow, CostUsageTotals } from '@onething/contract/cost'
import type { CostRepricedLine, CostRequest } from './cost-request.js'

export type CostUsageDays = Record<string, Record<string, Record<string, CostUsageTotals>>>

interface CostUsageRange {
  readonly from: string
  readonly to: string
}

const DEFAULT_USAGE_RANGE_DAYS = 30

const NANO_USD_PER_USD = 1e9

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

function dayTextOf(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`
}

export function localDayOf(ms: number): string {
  return dayTextOf(new Date(ms))
}

function dayShiftedBy(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number)
  return dayTextOf(new Date(year, month - 1, date + days))
}

export function usageRangeOf(input: { readonly from?: string; readonly to?: string }, today: string): CostUsageRange {
  const to = input.to ?? today
  return { from: input.from ?? dayShiftedBy(to, 1 - DEFAULT_USAGE_RANGE_DAYS), to }
}

function modelKeyOf(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`
}

function providerOfModelKey(modelKey: string): string {
  const slash = modelKey.indexOf('/')
  return slash < 0 ? modelKey : modelKey.slice(0, slash)
}

function sumUsd(a: number, b: number): number {
  return Math.round((a + b) * NANO_USD_PER_USD) / NANO_USD_PER_USD
}

function emptyTotals(): CostUsageTotals {
  return { requests: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0, usd: 0, unpriced: 0 }
}

function addTotals(into: CostUsageTotals, from: CostUsageTotals): void {
  into.requests += from.requests
  into.inputTokens += from.inputTokens
  into.outputTokens += from.outputTokens
  into.cachedInputTokens += from.cachedInputTokens
  into.reasoningTokens += from.reasoningTokens
  into.usd = sumUsd(into.usd, from.usd)
  into.unpriced += from.unpriced
}

function totalsAt(days: CostUsageDays, day: string, spaceId: string, model: { readonly providerId: string; readonly modelId: string }): CostUsageTotals {
  const spaces = days[day] ?? {}
  days[day] = spaces
  const models = spaces[spaceId] ?? {}
  spaces[spaceId] = models
  const key = modelKeyOf(model.providerId, model.modelId)
  const totals = models[key] ?? emptyTotals()
  models[key] = totals
  return totals
}

export function addRepriced(days: CostUsageDays, day: string, spaceId: string, line: CostRepricedLine): void {
  const totals = totalsAt(days, day, spaceId, line)
  totals.usd = sumUsd(totals.usd, line.usd - line.usdBefore)
  totals.unpriced -= line.unpricedBefore
}

export function addRequest(days: CostUsageDays, day: string, spaceId: string, request: CostRequest): void {
  const totals = totalsAt(days, day, spaceId, request)
  totals.requests += 1
  totals.inputTokens += request.usage.inputTokens
  totals.outputTokens += request.usage.outputTokens
  totals.cachedInputTokens += request.usage.cachedInputTokens ?? 0
  totals.reasoningTokens += request.usage.reasoningTokens ?? 0
  if (request.usd === null) totals.unpriced += 1
  else totals.usd = sumUsd(totals.usd, request.usd)
}

export function daysTogether(...books: readonly CostUsageDays[]): CostUsageDays {
  const all: CostUsageDays = {}
  for (const book of books) {
    for (const [day, spaces] of Object.entries(book)) {
      for (const [spaceId, models] of Object.entries(spaces)) {
        for (const [modelKey, totals] of Object.entries(models)) {
          const slash = modelKey.indexOf('/')
          addTotals(totalsAt(all, day, spaceId, { providerId: modelKey.slice(0, slash), modelId: modelKey.slice(slash + 1) }), totals)
        }
      }
    }
  }
  return all
}

function rowKeyOf(by: CostUsageGrouping, day: string, spaceId: string, modelKey: string): string {
  if (by === 'day') return day
  if (by === 'space') return spaceId
  if (by === 'model') return modelKey
  return providerOfModelKey(modelKey)
}

export function usageOf(days: CostUsageDays, range: CostUsageRange, by: CostUsageGrouping, onlySpace?: string): CostUsage {
  const rows = new Map<string, CostUsageTotals>()
  const total = emptyTotals()
  const inRange = Object.keys(days).filter((day) => day >= range.from && day <= range.to).sort()
  for (const day of inRange) {
    for (const [spaceId, models] of Object.entries(days[day])) {
      if (onlySpace !== undefined && spaceId !== onlySpace) continue
      for (const [modelKey, totals] of Object.entries(models)) {
        const key = rowKeyOf(by, day, spaceId, modelKey)
        const row = rows.get(key) ?? emptyTotals()
        rows.set(key, row)
        addTotals(row, totals)
        addTotals(total, totals)
      }
    }
  }
  const sorted: CostUsageRow[] = [...rows.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, row]) => ({ key, ...row }))
  return { rows: sorted, total }
}
