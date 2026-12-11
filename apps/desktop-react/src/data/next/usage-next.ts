import type { ContractClient } from '@onething/client-next/client-next-client'
import { costContract, type CostContract, type CostUsageRow, type CostUsageTotals } from '@onething/contract/cost'
import { modelsContract, type ModelsContract } from '@onething/contract/models'
import { createQueryFamily, type Query, type QueryFamily } from '../kernel'
import type { UsageBackend, UsageRangeDays, UsageRow, UsageTotals, UsageView } from '../usage-backend'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'


export type NextUsageFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextUsageDeps {
  readonly cost: () => Promise<ContractClient<CostContract>>
  readonly models: () => Promise<ContractClient<ModelsContract>>
  readonly stream: () => NextUsageFeed
  readonly now: () => number
}

const DEFAULT_DEPS: NextUsageDeps = { cost: () => nextApi(costContract), models: () => nextApi(modelsContract), stream: nextStream, now: () => Date.now() }

export function localDay(ms: number): string {
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function rangeOf(days: number, now: number): { from: string; to: string } {
  const today = new Date(now)
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1))
  return { from: localDay(first.getTime()), to: localDay(now) }
}

const ZERO: UsageTotals = { requests: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0, usd: 0, unpriced: 0 }

function totalsOf(row: CostUsageTotals): UsageTotals {
  return {
    requests: row.requests,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cachedInputTokens: row.cachedInputTokens,
    reasoningTokens: row.reasoningTokens,
    usd: row.usd,
    unpriced: row.unpriced,
  }
}

function rowOf(row: CostUsageRow, label: string = row.key): UsageRow {
  return { key: row.key, label, ...totalsOf(row) }
}

export function usageLabels(names: ReadonlyMap<string, string>): { provider: (key: string) => string; model: (key: string) => string } {
  const provider = (key: string) => names.get(key) ?? key
  return {
    provider,
    model: (key) => {
      const cut = key.indexOf('/')
      return cut < 0 ? key : `${provider(key.slice(0, cut))} · ${key.slice(cut + 1)}`
    },
  }
}

export function fillDays(rows: readonly CostUsageRow[], from: string, to: string): UsageRow[] {
  const byDay = new Map(rows.map((row) => [row.key, row]))
  const [y, m, d] = from.split('-').map(Number) as [number, number, number]
  const out: UsageRow[] = []
  for (let cursor = new Date(y, m - 1, d); ; cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1)) {
    const key = localDay(cursor.getTime())
    const hit = byDay.get(key)
    out.push(hit ? rowOf(hit) : { key, label: key, ...ZERO })
    if (key >= to || out.length > 400) break
  }
  return out
}

function ranked(rows: readonly CostUsageRow[], label: (key: string) => string): UsageRow[] {
  return rows
    .map((row) => rowOf(row, label(row.key)))
    .sort((a, b) => b.usd - a.usd || b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) || a.key.localeCompare(b.key))
}

export class NextUsageBackend implements UsageBackend {
  readonly #deps: NextUsageDeps
  readonly #reports: QueryFamily<UsageView>
  #offs: Array<() => void> | undefined

  constructor(deps: NextUsageDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.#reports = createQueryFamily<UsageView>('usage.next.report', async (ctx) => {
      this.#listen()
      const { from, to } = rangeOf(Number(ctx.key), deps.now())
      const cost = await deps.cost()
      const [days, providers, models, roster] = await Promise.all([
        cost.queries.usage({ from, to, by: 'day' }),
        cost.queries.usage({ from, to, by: 'provider' }),
        cost.queries.usage({ from, to, by: 'model' }),
        deps.models().then((api) => api.queries.list({ includeDisabled: true })).catch(() => null),
      ])
      const labels = usageLabels(new Map((roster?.providers ?? []).map((card) => [card.id, card.name] as const)))
      return {
        from,
        to,
        days: fillDays(days.rows, from, to),
        byProvider: ranked(providers.rows, labels.provider),
        byModel: ranked(models.rows, labels.model),
        total: totalsOf(days.total),
      }
    })
  }

  report(days: UsageRangeDays): Query<UsageView> {
    return this.#reports.get(String(days))
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('cost.updated', () => this.#reports.invalidate()),
      stream.onReady(({ first }) => {
        if (!first) this.#reports.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.#reports.reset()
  }
}
