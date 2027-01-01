import { describe, expect, it } from 'vitest'
import { BROWSER_PACE_RULES, BrowserPace } from '../browser-pace.js'

describe('出声按站点限速', () => {
  it('第一次不等;之后离上一次不够随机间隔就等差的那一段;站点之间各算各的', () => {
    let now = 0
    const pace = new BrowserPace({ now: () => now }, { gapMs: [10_000, 20_000], caps: [] }, () => 0.25)
    expect(pace.plan('x.com')).toEqual({ waitMs: 0, overCap: null })
    pace.record('x.com')
    now = 4_000
    expect(pace.plan('x.com').waitMs).toBe(8_500)
    expect(pace.plan('weibo.com').waitMs).toBe(0)
    now = 20_000
    expect(pace.plan('x.com').waitMs).toBe(0)
  })

  it('滑动窗口里次数到了上限就报超了哪一条;窗口滑过去就不算;forgive 之后重新计数', () => {
    let now = 0
    const pace = new BrowserPace({ now: () => now }, { gapMs: [0, 0], caps: [{ windowMs: 60_000, max: 3 }, { windowMs: 3_600_000, max: 5 }] })
    for (let i = 0; i < 3; i += 1) { pace.record('x.com'); now += 1_000 }
    expect(pace.plan('x.com').overCap).toEqual({ windowMs: 60_000, max: 3, count: 3 })
    now += 60_000
    expect(pace.plan('x.com').overCap).toBeNull()
    pace.record('x.com')
    pace.record('x.com')
    expect(pace.plan('x.com').overCap).toEqual({ windowMs: 3_600_000, max: 5, count: 5 })
    pace.forgive('x.com')
    expect(pace.plan('x.com').overCap).toBeNull()
  })

  it('缺省规则:隔 6 到 15 秒,10 分钟 10 次、1 小时 40 次', () => {
    expect(BROWSER_PACE_RULES).toEqual({ gapMs: [6_000, 15_000], caps: [{ windowMs: 600_000, max: 10 }, { windowMs: 3_600_000, max: 40 }] })
  })
})
