import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { costContract, type CostSummary } from '@onething/contract/cost'
import type { SealedSessionRecord, Usage } from '@onething/contract/session-records'
import { defineExtension, invalidInput, type ExtensionApi } from '@onething/backend-next/extension'

export const COST_REQUEST_RECORD = 'ext/cost/request'

export interface CostRequest {
  readonly runId: string
  readonly requestIndex: number
  readonly purpose: string
  readonly providerId: string
  readonly modelId: string
  readonly usage: Usage
  readonly usd: number | null
}

export function priceOf(perMillion: { readonly input: number; readonly output: number }, usage: Usage): number {
  return (usage.inputTokens * perMillion.input + usage.outputTokens * perMillion.output) / 1_000_000
}

export function summarize(records: readonly SealedSessionRecord[]): CostSummary {
  const byPurpose: Record<string, { usd: number; requests: number }> = {}
  let usd = 0
  let requests = 0
  let unpriced = 0
  for (const record of records) {
    if (record.type !== COST_REQUEST_RECORD) continue
    const cost = record.data as CostRequest
    requests += 1
    const bucket = byPurpose[cost.purpose] ?? { usd: 0, requests: 0 }
    bucket.requests += 1
    if (cost.usd === null) unpriced += 1
    else {
      usd += cost.usd
      bucket.usd += cost.usd
    }
    byPurpose[cost.purpose] = bucket
  }
  return { usd, requests, unpriced, byPurpose }
}

async function readSession(api: ExtensionApi, sessionId: string): Promise<readonly SealedSessionRecord[]> {
  try {
    return await api.ledger.read(sessionId)
  } catch {
    throw new ContractError('SESSION_NOT_FOUND', `没有这个会话:${sessionId}`)
  }
}

export const costExtension = defineExtension({
  manifest: {
    id: 'cost',
    name: '花费读数',
    version: '0.0.0',
    description: '看每次模型请求(含辅助请求,按 purpose 分)的用量,乘目录里的单价记一条 ext/cost/request,发 cost.updated 信号;查询 cost.session 按会话汇总。目录里没有单价的请求记 usd 为空、计进 unpriced。',
  },
  activate(api) {
    api.stages.observe('request.after', async (request, ctx) => {
      if (ctx.sessionId === '' || request.error !== null) return
      const info = api.models.info(request.providerId, request.modelId)
      const usd = info === null ? null : priceOf(info.pricePerMillionTokens, request.usage)
      const data: CostRequest = { runId: request.runId, requestIndex: request.index, purpose: request.purpose, providerId: request.providerId, modelId: request.modelId, usage: request.usage, usd }
      await api.ledger.append(ctx.sessionId, { type: COST_REQUEST_RECORD, data })
      const total = summarize(await api.ledger.read(ctx.sessionId))
      api.signals.emit('cost.updated', { sessionId: ctx.sessionId, runId: request.runId, purpose: request.purpose, usd, totalUsd: total.usd })
    })
    const routes = new Hono()
    routes.post('/api/cost/session', zValidator('json', costContract.queries.session.input, invalidInput), async (c) => c.json(summarize(await readSession(api, c.req.valid('json').sessionId))))
    api.http.mount(routes, [costContract])
  },
})
