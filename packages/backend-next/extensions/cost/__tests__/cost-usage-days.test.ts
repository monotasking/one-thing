import { describe, expect, it } from 'vitest'
import type { CostRequest } from '../cost-request.js'
import { addRequest, usageOf, type CostUsageDays } from '../cost-usage-days.js'

const request = (usd: number): CostRequest => ({ runId: 'r', requestIndex: 0, purpose: 'main', providerId: 'fake', modelId: 'fake-counted', usage: { inputTokens: 1, outputTokens: 1 }, usd })

describe('按日汇总的金额', () => {
  it('同样几条请求换个顺序加(实时按到达顺序、重建按会话顺序),usd 逐字相等', () => {
    const usds = [0.002139, 0.0021, 0.002157, 0.00216, 0.000001, 0.1]
    const inOrder: CostUsageDays = {}
    const reversed: CostUsageDays = {}
    for (const usd of usds) addRequest(inOrder, '2026-10-20', 'default', request(usd))
    for (const usd of [...usds].reverse()) addRequest(reversed, '2026-10-20', 'default', request(usd))
    const range = { from: '2026-10-20', to: '2026-10-20' }
    expect(usageOf(inOrder, range, 'model')).toEqual(usageOf(reversed, range, 'model'))
    expect(usageOf(inOrder, range, 'model').total.usd).toBe(0.108557)
  })
})
