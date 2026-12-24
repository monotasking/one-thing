import type { SealedSessionRecord } from '@onething/contract/session-records'
import { usdOf } from './cost-price.js'
import { COST_REPRICED_RECORD, COST_REQUEST_RECORD, type CostRepriced, type CostRepricedLine, type CostRequest, type TokenRates } from './cost-request.js'
import { localDayOf } from './cost-usage-days.js'

type RatesLookup = (request: CostRequest, time: number) => TokenRates | null

function repricedThrough(records: readonly SealedSessionRecord[]): number {
  return records.reduce((seq, record) => (record.type === COST_REPRICED_RECORD ? Math.max(seq, (record.data as CostRepriced).throughSeq) : seq), 0)
}

export function repricedOf(records: readonly SealedSessionRecord[], ratesAt: RatesLookup): CostRepriced | null {
  const done = repricedThrough(records)
  const lines = new Map<string, CostRepricedLine>()
  for (const record of records) {
    if (record.type !== COST_REQUEST_RECORD || record.seq <= done) continue
    const request = record.data as CostRequest
    const rates = request.rates === undefined ? ratesAt(request, record.time) : null
    if (rates === null) continue
    const { providerId, modelId, purpose } = request
    const key = JSON.stringify([localDayOf(record.time), providerId, modelId, purpose])
    const line = lines.get(key) ?? { time: record.time, providerId, modelId, purpose, requests: 0, unpricedBefore: 0, usdBefore: 0, usd: 0 }
    lines.set(key, {
      ...line,
      requests: line.requests + 1,
      unpricedBefore: line.unpricedBefore + (request.usd === null ? 1 : 0),
      usdBefore: line.usdBefore + (request.usd ?? 0),
      usd: line.usd + usdOf(rates, request.usage),
    })
  }
  const throughSeq = records.at(-1)?.seq ?? 0
  return lines.size === 0 ? null : { throughSeq, lines: [...lines.values()] }
}
