import { describe, expect, it } from 'vitest'
import { opencodeGoUsage } from '../opencode-usage.js'

const DOCUMENTED = {
  usage: {
    rolling: { status: 'ok', percent: 30, resetsAt: '2026-11-21T15:00:00.000Z' },
    weekly: { status: 'rate-limited', percent: 100, resetsAt: '2026-11-23T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 50, resetsAt: '2026-12-01T00:00:00.000Z' },
  },
}

describe('opencode Go 限额', () => {
  const source = opencodeGoUsage('https://opencode.ai/inference/go')

  it('用同一把钥匙查官方的 usage 接口', () => {
    expect(source.request('k')).toMatchObject({ url: 'https://opencode.ai/inference/go/v1/usage', headers: { authorization: 'Bearer k' } })
  })

  it('官方例子读成三个窗口,有一个用满就不能用', () => {
    expect(source.read(DOCUMENTED)).toEqual({
      available: false,
      items: [],
      limits: [
        { window: 'fiveHour', percent: 30, resetsAt: Date.UTC(2026, 10, 21, 15) },
        { window: 'week', percent: 100, resetsAt: Date.UTC(2026, 10, 23) },
        { window: 'month', percent: 50, resetsAt: Date.UTC(2026, 11, 1) },
      ],
    })
  })

  it('认不出的回答读成空', () => {
    expect(source.read({ usage: {} })).toBeNull()
  })
})
