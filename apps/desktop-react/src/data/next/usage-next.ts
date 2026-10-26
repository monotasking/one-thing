import type { ContractClient } from '@onething/client-next/client-next-client'
import { costContract, type CostContract, type CostUsageRow, type CostUsageTotals } from '@onething/contract/cost'
import { modelsContract, type ModelsContract } from '@onething/contract/models'
import { createQueryFamily, type Query, type QueryFamily } from '../kernel'
import type { UsageBackend, UsageRangeDays, UsageRow, UsageTotals, UsageView } from '../usage-backend'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **设置页「用量」的新后端那一套**(10-26;接缝 `../usage-backend.ts`)。
 *
 *  · 一格读数 = `cost.usage` 三发并行:`by: day`、`by: provider`、`by: model`,同一段日子(`from` / `to` 按这台机器的本地日子算 ——
 *    后端是这台机器上的子进程,两边的本地时区是同一个);按天那张补齐没有请求的日子(全 0 的一行);分项表的名字查 `models.list`
 *    的服务商卡(连停用的一起;查不到 —— 比如那家扩展卸了 —— 就写 id,读不到名册也照常出数);
 *  · **推送**:`cost.updated`(又记了一笔花费)→ 所有格后台对账;流重新接上那一拍 → 同样。第一次取数时才订(import 不做事),
 *    `close()` 退订。
 */

export type NextUsageFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextUsageDeps {
  readonly cost: () => Promise<ContractClient<CostContract>>
  readonly models: () => Promise<ContractClient<ModelsContract>>
  readonly stream: () => NextUsageFeed
  /** 「今天」是哪一刻(测试钉住)。 */
  readonly now: () => number
}

const DEFAULT_DEPS: NextUsageDeps = { cost: () => nextApi(costContract), models: () => nextApi(modelsContract), stream: nextStream, now: () => Date.now() }

/** 本地日子 `YYYY-MM-DD`。 */
export function localDay(ms: number): string {
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 近 `days` 天(含今天)的头尾两天。按日历往回数,不按 24 小时乘(夏令时那一天不是 24 小时)。 */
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

/** 服务商 id → 名字(查不到答 id)。按模型的 key 是 `服务商/模型`,写成「名字 · 模型」。 */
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

/** 按天那张补齐:`from` 到 `to` 每天一行,后端没答的那天是全 0。 */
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

/** 分项表按花费从多到少排,同花费按 token,再按名字(排名不随取数抖动)。 */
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
