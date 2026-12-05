import { describe, expect, it } from 'vitest'
import { ExtensionTimings, roundMs, slowThresholdMs } from '../extension-timings.js'

describe('ExtensionTimings', () => {
  it('按扩展 × 面累计次数、总耗时、最长、最近与超预算次数;transform 没有排队,等待是 null', () => {
    const timings = new ExtensionTimings()
    timings.record({ id: 'a', surface: 'transform:turnSetup', budgetMs: 2_000, ms: 10, waitMs: null, overBudget: false })
    timings.record({ id: 'a', surface: 'transform:turnSetup', budgetMs: 2_000, ms: 30, waitMs: null, overBudget: false })
    timings.record({ id: 'a', surface: 'transform:turnSetup', budgetMs: 2_000, ms: 20, waitMs: null, overBudget: true })
    expect(timings.rows()).toEqual([
      { id: 'a', surface: 'transform:turnSetup', budgetMs: 2_000, calls: 3, totalMs: 60, maxMs: 30, lastMs: 20, overBudget: 1, waitTotalMs: null, waitMaxMs: null },
    ])
  })

  it('observe 的排队等待单独累计;不限时的面 budgetMs 是 null;按总耗时从大到小排,一样大按 id 再按面', () => {
    const timings = new ExtensionTimings()
    timings.record({ id: 'b', surface: 'observe:settle', budgetMs: 5_000, ms: 5, waitMs: 0, overBudget: false })
    timings.record({ id: 'b', surface: 'observe:settle', budgetMs: 5_000, ms: 5, waitMs: 40, overBudget: false })
    timings.record({ id: 'c', surface: 'transform:view', budgetMs: Number.POSITIVE_INFINITY, ms: 100, waitMs: null, overBudget: false })
    timings.record({ id: 'a', surface: 'transform:view', budgetMs: Number.POSITIVE_INFINITY, ms: 10, waitMs: null, overBudget: false })
    timings.record({ id: 'a', surface: 'observe:view', budgetMs: 30_000, ms: 10, waitMs: 1, overBudget: false })
    expect(timings.rows().map(({ id, surface, totalMs, budgetMs, waitTotalMs, waitMaxMs }) => ({ id, surface, totalMs, budgetMs, waitTotalMs, waitMaxMs }))).toEqual([
      { id: 'c', surface: 'transform:view', totalMs: 100, budgetMs: null, waitTotalMs: null, waitMaxMs: null },
      { id: 'a', surface: 'observe:view', totalMs: 10, budgetMs: 30_000, waitTotalMs: 1, waitMaxMs: 1 },
      { id: 'a', surface: 'transform:view', totalMs: 10, budgetMs: null, waitTotalMs: null, waitMaxMs: null },
      { id: 'b', surface: 'observe:settle', totalMs: 10, budgetMs: 5_000, waitTotalMs: 40, waitMaxMs: 40 },
    ])
  })

  it('累计用原始读数,只在交出去时取两位小数:很多次零点零几毫秒加起来不会变成 0', () => {
    const timings = new ExtensionTimings()
    for (let i = 0; i < 1_000; i++) timings.record({ id: 'a', surface: 'transform:environment', budgetMs: 50, ms: 0.004, waitMs: null, overBudget: false })
    const [row] = timings.rows()
    expect(row?.totalMs).toBe(4)
    expect(row?.maxMs).toBe(0)
    expect(roundMs(1.23456)).toBe(1.23)
  })

  it('慢的门槛是预算的一半;不限时的面是 1 秒', () => {
    expect(slowThresholdMs(50)).toBe(25)
    expect(slowThresholdMs(5_000)).toBe(2_500)
    expect(slowThresholdMs(Number.POSITIVE_INFINITY)).toBe(1_000)
  })
})
