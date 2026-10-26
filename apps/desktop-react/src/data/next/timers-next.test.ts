import type { ContractClient } from '@onething/client-next/client-next-client'
import type { TimerContract } from '@onething/contract/timer'
import { describe, expect, it } from 'vitest'
import { fakeFeed, fakeSettings } from './__fixtures__/settings-fakes'
import type { NextJobListener } from './next-stream'
import { entriesOf, NextTimersBackend, timerViewsOf } from './timers-next'

/** 定时器的新后端那一套(10-26):卡片 × 原表(流程的标题)、整张表写回、流程起了对账。 */

const card = (id: string, extra = {}) => ({ id, cron: '0 9 * * *', timezone: null, nextAt: 2_000, problems: [], workflow: false, lastJobId: null, ...extra })

describe('定时器(新后端)', () => {
  it('原表里认不出的条目不要;卡片带流程的标题', () => {
    expect(entriesOf({ timers: [{ id: 'a', cron: '* * * * *' }, { cron: 'x' }, 'bad'] })).toEqual([{ id: 'a', cron: '* * * * *' }])
    const views = timerViewsOf([card('a', { workflow: true }), card('b')], [{ id: 'a', cron: '0 9 * * *', workflow: { title: '早报' } }, { id: 'b', cron: '0 9 * * *' }])
    expect(views.map((view) => [view.id, view.workflowTitle, view.nextAt])).toEqual([['a', '早报'], ['b', null]].map(([id, title]) => [id, title, 2_000]))
  })

  it('读一个工作区;整张表写回那个工作区那一份;流程起了(job/created)对账', async () => {
    const store = fakeSettings({ timer: { scope: 'space', value: { timers: [{ id: 'a', cron: '0 9 * * *', workflow: { id: 'w', start: 'n', nodes: {} } }] } } })
    const calls: unknown[] = []
    const timer = { queries: { list: async (input: unknown) => (calls.push(input), { timers: [card('a', { workflow: true })] }) } } as unknown as ContractClient<TimerContract>
    const feed = fakeFeed()
    const jobs = new Set<NextJobListener>()
    const backend = new NextTimersBackend({
      timer: async () => timer,
      settings: async () => store.settings,
      stream: () => ({ ...feed.feed, onJob: (listener) => (jobs.add(listener), () => void jobs.delete(listener)) }),
      now: () => 0,
    })
    const q = backend.timers('work')
    const off = q.subscribe(() => undefined)
    await q.ensure()
    expect(calls).toEqual([{ spaceId: 'work' }])
    expect(q.get().data![0]!.workflowTitle).toBe('')
    const entries = await backend.entries('work')
    await backend.save.run({ spaceId: 'work', entries: [...entries, { id: 'b', cron: '30 8 * * 1-5', timezone: 'Asia/Shanghai' }] })
    expect(store.calls.patch.at(-1)).toEqual({ id: 'timer', spaceId: 'work', patch: { timers: [entries[0], { id: 'b', cron: '30 8 * * 1-5', timezone: 'Asia/Shanghai' }] } })
    const before = calls.length
    for (const listener of jobs) listener('j9', { type: 'job/created' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(calls.length).toBeGreaterThan(before)
    off()
    backend.close()
    expect(jobs.size).toBe(0)
  })
})
