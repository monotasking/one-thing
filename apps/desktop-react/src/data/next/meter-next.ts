import { useMemo } from 'react'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { costContract, type CostContract, type CostSummary } from '@onething/contract/cost'
import { sessionContract, type SessionBudget, type SessionContract } from '@onething/contract/session'
import { whenFirstScreen } from '../first-screen'
import { createQueryFamily, useQuery } from '../kernel'
import type { QueryFamily } from '../kernel'
import { EMPTY_VIEW } from '../meter-backend'
import type { MeterBackend, MeterReads, MeterView, QuotaFacts } from '../meter-backend'
import { cacheHitPctOfTokens } from '../usage-backend'
import type { NextStreamFeed } from './session-task-next'
import { nextApi } from './next-connection'
import { nextStream } from './next-stream'


export interface NextMeterDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly cost: () => Promise<ContractClient<CostContract>>
  readonly stream: () => NextStreamFeed
}

const DEFAULT_DEPS: NextMeterDeps = {
  session: () => nextApi(sessionContract),
  cost: () => nextApi(costContract),
  stream: nextStream,
}

export interface NextMeterFacts {
  readonly sessionId: string
  readonly budget: SessionBudget | null
  readonly cost: CostSummary | null
}

export interface CostUpdate {
  readonly sessionId: string
  readonly runId: string
  readonly purpose: string
  readonly usd: number | null
  readonly totalUsd: number
  readonly totalInputTokens: number
  readonly totalCachedInputTokens: number
}


function readCount(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.round(value)
}

export function contextUsedOfBudget(budget: SessionBudget | null): number | null {
  if (!budget) return null
  const counted = readCount(budget.budget.totalTokens)
  const reported = readCount(budget.usage?.inputTokens)
  if (counted === null) return reported
  if (reported === null) return counted
  return Math.max(counted, reported)
}

export function costUsdOf(cost: CostSummary | null): number | null {
  if (!cost || cost.unpriced > 0) return null
  return Number.isFinite(cost.usd) && cost.usd >= 0 ? cost.usd : null
}

export function nextMeterViewOf(facts: NextMeterFacts | null, windowTokens: number | null): MeterView {
  if (!facts) return EMPTY_VIEW
  return {
    present: facts.budget !== null || facts.cost !== null,
    contextUsed: contextUsedOfBudget(facts.budget),
    contextMax: windowTokens !== null && windowTokens > 0 ? windowTokens : null,
    tokensIn: null,
    tokensOut: null,
    costUsd: costUsdOf(facts.cost),
    providerCostUsd: null,
    cacheHitPct: facts.cost === null ? null : cacheHitPctOfTokens(facts.cost),
  }
}

export function withCostUpdate(cost: CostSummary, update: CostUpdate): CostSummary {
  const bucket = cost.byPurpose[update.purpose] ?? { usd: 0, requests: 0 }
  return {
    usd: update.totalUsd,
    requests: cost.requests + 1,
    unpriced: cost.unpriced + (update.usd === null ? 1 : 0),
    inputTokens: update.totalInputTokens,
    cachedInputTokens: update.totalCachedInputTokens,
    byPurpose: { ...cost.byPurpose, [update.purpose]: { usd: bucket.usd + (update.usd ?? 0), requests: bucket.requests + 1 } },
  }
}

function costUpdateOf(payload: unknown): CostUpdate | null {
  const value = payload as Partial<CostUpdate> | null
  if (!value || typeof value.sessionId !== 'string' || typeof value.totalUsd !== 'number' || typeof value.purpose !== 'string') return null
  if (typeof value.totalInputTokens !== 'number' || typeof value.totalCachedInputTokens !== 'number') return null
  return {
    sessionId: value.sessionId,
    runId: typeof value.runId === 'string' ? value.runId : '',
    purpose: value.purpose,
    usd: typeof value.usd === 'number' ? value.usd : null,
    totalUsd: value.totalUsd,
    totalInputTokens: value.totalInputTokens,
    totalCachedInputTokens: value.totalCachedInputTokens,
  }
}

const REFRESH_ON = new Set(['run/end', 'session/compacted', 'ext/cost/repriced'])

const NO_QUOTA: { key: string; facts: QuotaFacts | null } = { key: '', facts: null }


export class NextMeterBackend implements MeterBackend {
  readonly #deps: NextMeterDeps
  readonly facts: QueryFamily<NextMeterFacts>
  readonly reads: MeterReads
  #offs: Array<() => void> | undefined

  constructor(deps: NextMeterDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.facts = createQueryFamily<NextMeterFacts>('meter.next.facts', async (ctx) => {
      const sessionId = ctx.key
      const [budget, cost] = await Promise.all([
        deps.session().then((api) => api.queries.budget({ sessionId })).catch(() => null),
        deps.cost().then((api) => api.queries.session({ sessionId })).catch(() => null),
      ])
      return { sessionId, budget, cost }
    })
    this.reads = nextMeterReads(this)
  }

  async watch(sessionId: string, isWatching: (sessionId: string) => boolean): Promise<void> {
    this.#offs ??= this.#listen()
    await whenFirstScreen(sessionId)
    if (!isWatching(sessionId)) return
    await this.facts.get(sessionId).ensure()
  }

  unwatchAll(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
  }

  async refetch(sessionId: string): Promise<void> {
    await this.facts.get(sessionId).refetch()
  }

  reset(): void {
    this.unwatchAll()
    this.facts.reset()
  }

  #known(sessionId: string): boolean {
    return this.facts.keys().includes(sessionId)
  }

  #listen(): Array<() => void> {
    const stream = this.#deps.stream()
    return [
      stream.onRecord((sessionId, record) => {
        if (REFRESH_ON.has(record.type)) this.facts.invalidate(sessionId)
      }),
      stream.onSignal('cost.updated', (payload) => {
        const update = costUpdateOf(payload)
        if (!update || !this.#known(update.sessionId)) return
        const query = this.facts.get(update.sessionId)
        const held = query.get().data
        if (held?.cost) query.patch({ ...held, cost: withCostUpdate(held.cost, update) })
        else query.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (!first) this.facts.invalidate()
      }),
    ]
  }
}

function nextMeterReads(backend: NextMeterBackend): MeterReads {
  return {
    useView: (sessionId, windowTokens) => {
      const facts = useQuery(backend.facts.get(sessionId)).data ?? null
      return useMemo(() => nextMeterViewOf(facts, windowTokens), [facts, windowTokens])
    },
    useQuotaFacts: () => NO_QUOTA,
  }
}
