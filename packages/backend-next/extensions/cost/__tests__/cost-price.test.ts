import { describe, expect, it } from 'vitest'
import { ratesOf, usdOf } from '../cost-price.js'

const OPUS = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }

describe('一次请求的单价与金额', () => {
  it('输入总数里的缓存命中按命中价、写入按写入价、其余按输入价', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 700_000, cacheWriteInputTokens: 200_000 }
    expect(usdOf(ratesOf(OPUS, usage.inputTokens), usage)).toBeCloseTo(0.1 * 4 + 0.7 * 0.2 + 0.2 * 5 + 0.1 * 20, 12)
  })

  it('没有缓存价的模型,命中与写入都按输入价', () => {
    const usage = { inputTokens: 500_000, outputTokens: 100_000, cachedInputTokens: 400_000, cacheWriteInputTokens: 50_000 }
    expect(usdOf(ratesOf({ input: 2, output: 10 }, usage.inputTokens), usage)).toBeCloseTo(2, 12)
  })

  it('输入超过长上下文线才整笔换到那一档,正好等于线还是原价;有几条线取越过的最高一条', () => {
    const price = { input: 1, output: 2, cacheRead: 0.1, longContext: [{ aboveInputTokens: 200_000, input: 2, output: 4, cacheRead: 0.2 }, { aboveInputTokens: 500_000, input: 3, output: 6 }] }
    expect(ratesOf(price, 200_000)).toEqual({ input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 })
    expect(ratesOf(price, 200_001)).toEqual({ input: 2, output: 4, cacheRead: 0.2, cacheWrite: 2 })
    expect(ratesOf(price, 600_000)).toEqual({ input: 3, output: 6, cacheRead: 3, cacheWrite: 3 })
  })

  it('时段倍数乘在四个价上', () => {
    expect(ratesOf(OPUS, 1, 2)).toEqual({ input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 })
  })

  it('厂商报的命中比输入总数还多时,未命中按零算,不出负数', () => {
    expect(usdOf(ratesOf(OPUS, 10), { inputTokens: 10, outputTokens: 0, cachedInputTokens: 1_000_000 })).toBeCloseTo(0.2, 12)
  })
})
