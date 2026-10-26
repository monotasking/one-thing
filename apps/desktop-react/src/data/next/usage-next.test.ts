import type { ContractClient } from '@onething/client-next/client-next-client'
import type { CostContract, CostUsageRow } from '@onething/contract/cost'
import type { ModelsContract } from '@onething/contract/models'
import { describe, expect, it } from 'vitest'
import { fakeFeed, tick } from './__fixtures__/settings-fakes'
import { fillDays, localDay, NextUsageBackend, rangeOf, usageLabels } from './usage-next'

/** 设置页「用量」的新后端那一套(10-26):日子怎么算、补齐没有请求的日子、名字查名册、又记一笔就对账。 */

const row = (key: string, usd: number, input = 100, output = 50): CostUsageRow => ({ key, requests: 1, inputTokens: input, outputTokens: output, cachedInputTokens: 0, reasoningTokens: 0, usd, unpriced: 0 })
const total = { requests: 3, inputTokens: 300, outputTokens: 150, cachedInputTokens: 0, reasoningTokens: 0, usd: 0.6, unpriced: 1 }
const NOW = new Date(2026, 9, 26, 15, 0).getTime()

function fakeCost() {
  const calls: Array<{ from?: string; to?: string; by: string }> = []
  const cost = {
    queries: {
      usage: async (input: { from?: string; to?: string; by: string }) => {
        calls.push(input)
        if (input.by === 'day') return { rows: [row('2026-10-24', 0.1), row('2026-10-26', 0.5)], total }
        if (input.by === 'provider') return { rows: [row('fake', 0.1), row('deepseek', 0.5)], total }
        return { rows: [row('fake/fake-1', 0.1), row('deepseek/deepseek-chat', 0.5)], total }
      },
    },
  } as unknown as ContractClient<CostContract>
  const models = { queries: { list: async () => ({ providers: [{ id: 'deepseek', name: 'DeepSeek' }], models: [] }) } } as unknown as ContractClient<ModelsContract>
  return { calls, cost, models }
}

describe('用量(新后端)', () => {
  it('近几天按日历往回数,含今天;按天那张补齐没有请求的日子', () => {
    expect(rangeOf(7, NOW)).toEqual({ from: '2026-10-20', to: '2026-10-26' })
    expect(localDay(NOW)).toBe('2026-10-26')
    const days = fillDays([row('2026-10-24', 0.1)], '2026-10-23', '2026-10-25')
    expect(days.map((one) => [one.key, one.usd])).toEqual([['2026-10-23', 0], ['2026-10-24', 0.1], ['2026-10-25', 0]])
  })

  it('名字:服务商查名册(查不到写 id),按模型写「名字 · 模型」', () => {
    const labels = usageLabels(new Map([['deepseek', 'DeepSeek']]))
    expect(labels.provider('deepseek')).toBe('DeepSeek')
    expect(labels.provider('fake')).toBe('fake')
    expect(labels.model('deepseek/deepseek-chat')).toBe('DeepSeek · deepseek-chat')
  })

  it('一格读数 = 三发同一段日子;分项按花费从多到少;又记一笔花费后台对账', async () => {
    const fake = fakeCost()
    const feed = fakeFeed()
    const backend = new NextUsageBackend({ cost: async () => fake.cost, models: async () => fake.models, stream: () => feed.feed, now: () => NOW })
    const report = backend.report(7)
    const off = report.subscribe(() => undefined)
    await report.ensure()
    const view = report.get().data!
    expect(fake.calls.map((one) => one.by)).toEqual(['day', 'provider', 'model'])
    expect(fake.calls.every((one) => one.from === '2026-10-20' && one.to === '2026-10-26')).toBe(true)
    expect(view.days).toHaveLength(7)
    expect(view.byProvider.map((one) => one.label)).toEqual(['DeepSeek', 'fake'])
    expect(view.byModel[0]!.label).toBe('DeepSeek · deepseek-chat')
    expect(view.total.unpriced).toBe(1)
    feed.signal('cost.updated', { sessionId: 's', runId: 'r', purpose: 'turn', usd: 0.01, totalUsd: 0.01 })
    await tick()
    await tick()
    expect(fake.calls).toHaveLength(6)
    off()
    backend.close()
    expect(feed.listeners()).toBe(0)
  })
})
