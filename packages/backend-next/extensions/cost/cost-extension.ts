import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { costContract, type CostReprice, type CostSummary } from '@onething/contract/cost'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { defineExtension, invalidInput, type ExtensionApi } from '@onething/backend-next/extension'
import { ratesAt, usdOf } from './cost-price.js'
import { repricedOf } from './cost-reprice.js'
import { COST_REPRICED_RECORD, COST_REQUEST_RECORD, type CostRepriced, type CostRequest } from './cost-request.js'
import { CostUsageBook } from './cost-usage-book.js'

export function summarize(records: readonly SealedSessionRecord[]): CostSummary {
  const byPurpose: Record<string, { usd: number; requests: number }> = {}
  let usd = 0
  let requests = 0
  let unpriced = 0
  let inputTokens = 0
  let cachedInputTokens = 0
  for (const record of records) {
    if (record.type === COST_REPRICED_RECORD) {
      for (const line of (record.data as CostRepriced).lines) {
        const change = line.usd - line.usdBefore
        const bucket = byPurpose[line.purpose] ?? { usd: 0, requests: 0 }
        byPurpose[line.purpose] = { ...bucket, usd: bucket.usd + change }
        usd += change
        unpriced -= line.unpricedBefore
      }
      continue
    }
    if (record.type !== COST_REQUEST_RECORD) continue
    const cost = record.data as CostRequest
    requests += 1
    inputTokens += cost.usage.inputTokens
    cachedInputTokens += cost.usage.cachedInputTokens ?? 0
    const bucket = byPurpose[cost.purpose] ?? { usd: 0, requests: 0 }
    bucket.requests += 1
    if (cost.usd === null) unpriced += 1
    else {
      usd += cost.usd
      bucket.usd += cost.usd
    }
    byPurpose[cost.purpose] = bucket
  }
  return { usd, requests, unpriced, inputTokens, cachedInputTokens, byPurpose }
}

async function costRecordsOf(api: ExtensionApi, sessionId: string): Promise<readonly SealedSessionRecord[]> {
  let node: unknown
  try {
    node = (await api.sessions.get(sessionId)).ext.cost
  } catch {
    throw new ContractError('SESSION_NOT_FOUND', `没有这个会话:${sessionId}`)
  }
  return Array.isArray(node) ? node.filter(isCostRecord) : []
}

function hasLedger(api: ExtensionApi, sessionId: string): boolean {
  try {
    api.sessions.spaceOf(sessionId)
    return true
  } catch {
    return false
  }
}

function isCostRecord(record: unknown): record is SealedSessionRecord {
  const type = typeof record === 'object' && record !== null ? (record as { readonly type?: unknown }).type : null
  return type === COST_REQUEST_RECORD || type === COST_REPRICED_RECORD
}

async function repriceEverySession(api: ExtensionApi, book: CostUsageBook): Promise<CostReprice> {
  const sessionIds = new Set([...book.countedSessions(), ...(await api.sessions.list()).map((card) => card.id)])
  const answer = { sessions: 0, requests: 0, usdBefore: 0, usd: 0, unreadable: 0 }
  for (const sessionId of sessionIds) {
    try {
      const spaceId = api.sessions.spaceOf(sessionId)
      const repriced = repricedOf(await api.ledger.read(sessionId), (request, time) => ratesAt(api, spaceId, request, time))
      if (repriced === null) continue
      await api.ledger.append(sessionId, { type: COST_REPRICED_RECORD, data: repriced })
      answer.sessions += 1
      for (const line of repriced.lines) {
        answer.requests += line.requests
        answer.usdBefore += line.usdBefore
        answer.usd += line.usd
      }
    } catch (err) {
      answer.unreadable += 1
      api.log.warn('cost reprice skipped a session', { sessionId, err })
    }
  }
  return answer
}

export const costExtension = defineExtension({
  manifest: {
    id: 'cost',
    name: '花费读数',
    version: '0.0.0',
    description: '看每次模型请求(含辅助请求,按 purpose 分)的用量,乘目录里的单价记一条 ext/cost/request,发 cost.updated 信号;输入总数里缓存命中与写入的部分各按自己的价(目录没给就按输入价),输入超过长上下文线整笔换那一档,再乘服务商此刻的时段倍数,实际用的四个单价记在记录的 rates 里;命令 cost.reprice 把没有 rates 的旧请求按现在的价格重算,每个有变化的会话追加一条 ext/cost/repriced 写前后差额,原记录不动;查询 cost.session 按会话汇总(与每次请求后信号里的总额一样,从内存里那份折账的 ext/cost 节点算,不读账本)。不在会话里的请求(扩展单独借模型、一次性的检索)没有账本可记,按天、空间、模型累加进 truth 存储的 without-session.json,cost.usage 一起算,cost.reprice 不管它。目录里没有单价(或单价是估的)的请求记 usd 为空、计进 unpriced。跨会话的按日汇总是 derived 存储里的 usage.json(日期取记录时间在后端本机时区的日子,一天一格、格里先按空间再按 providerId/modelId 分(版本 2;版本对不上就从全部账本重建),外加每个会话折到哪条 seq 的游标),只从经 api.sessions.observe 看到的 ext/cost/request 与 ext/cost/repriced 折出来,usd 每加一笔按纳美元(1e-9)取整、与加的顺序无关(实时按到达顺序、重建按会话顺序,读数逐字相等),写入原子、串行;查询 cost.usage 按 day / model / provider / space 读(给 spaceId 只算那个空间的会话;每笔请求算在它所在会话的空间名下),缺省到今天为止 30 天。启动时只读 usage.json,一本会话账都不开(B32);补账是懒的:第一次 cost.usage 查询时才经 api.sessions.list 列出没删的全部会话(含归档的),只补 lastSeq 比游标新的那几个(游标表里没有的从 seq 0 折起),游标相等的一个都不开,补完写一次文件、之后的查询不再补;文件不在、坏了或版本不对时启动记一行 warn,从空账起,第一次查询时把列出的每个会话从 seq 0 折到 lastSeq、写一份完整的 usage.json。在那之前看到的新记录照样跟着折(游标接得上就只挪游标,接不上就补那一个会话)。',
    storage: { kinds: ['derived', 'truth'] },
  },
  async activate(api) {
    const book = await CostUsageBook.open(api)
    api.onDispose(() => book.close())
    api.sessions.observe(({ sessionId, record }) => book.observe(sessionId, record))
    api.stages.observe('request.after', async (request, ctx) => {
      if (request.error !== null) return
      const now = api.clock.now()
      const rates = ratesAt(api, ctx.spaceId, request, now)
      const usd = rates === null ? null : usdOf(rates, request.usage)
      const data: CostRequest = { runId: request.runId, requestIndex: request.index, purpose: request.purpose, providerId: request.providerId, modelId: request.modelId, usage: request.usage, usd, ...(rates === null ? {} : { rates }) }
      if (!hasLedger(api, ctx.sessionId)) {
        await book.addWithoutSession(ctx.spaceId, now, data)
        return
      }
      await api.ledger.append(ctx.sessionId, { type: COST_REQUEST_RECORD, data })
      const total = summarize(await costRecordsOf(api, ctx.sessionId))
      api.signals.emit('cost.updated', { sessionId: ctx.sessionId, runId: request.runId, purpose: request.purpose, usd, totalUsd: total.usd, totalInputTokens: total.inputTokens, totalCachedInputTokens: total.cachedInputTokens })
    })
    let repricing: Promise<unknown> = Promise.resolve()
    const reprice = (): Promise<CostReprice> => {
      const next = repricing.then(() => repriceEverySession(api, book))
      repricing = next.catch(() => null)
      return next
    }
    const routes = new Hono()
    routes.post('/api/cost/reprice', zValidator('json', costContract.commands.reprice.input, invalidInput), async (c) => c.json(await reprice()))
    routes.post('/api/cost/session', zValidator('json', costContract.queries.session.input, invalidInput), async (c) => c.json(summarize(await costRecordsOf(api, c.req.valid('json').sessionId))))
    routes.post('/api/cost/usage', zValidator('json', costContract.queries.usage.input, invalidInput), async (c) => c.json(await book.usage(c.req.valid('json'))))
    api.http.mount(routes, [costContract])
  },
})
