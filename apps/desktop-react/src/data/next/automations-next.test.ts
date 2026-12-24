import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { TimerCard, TimerContract } from '@onething/contract/timer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeFeed, tick } from './__fixtures__/settings-fakes'
import { automationOf, NextAutomations } from './automations-next'

const card = (sessionId: string, extra: Partial<TimerCard> = {}): TimerCard => ({
  id: sessionId,
  cron: '0 9 * * 1-5',
  timezone: null,
  nextAt: 2_000,
  problems: [],
  workflow: false,
  lastJobId: null,
  message: { sessionId, text: '总结' },
  proposal: null,
  paused: false,
  missedAt: null,
  ...extra,
})

function rig(cards: TimerCard[], now = 0) {
  const calls: Array<[string, unknown]> = []
  const record = <T,>(name: string, answer: (input: never) => T) => async (input: unknown) => {
    calls.push([name, input])
    return answer(input as never)
  }
  const timer = {
    queries: { list: record('list', () => ({ timers: [...cards] })) },
    commands: {
      create: record('create', (input: { text: string; cron: string }) => {
        const made = card('new', { cron: input.cron, message: { sessionId: 'new', text: input.text } })
        cards.push(made)
        return made
      }),
      update: record('update', (input: { sessionId: string; paused?: boolean }) => {
        const at = cards.findIndex((one) => one.id === input.sessionId)
        if (at < 0) throw new ContractError('AUTOMATION_NOT_FOUND', '没有')
        cards[at] = { ...cards[at]!, paused: input.paused ?? cards[at]!.paused }
        return cards[at]!
      }),
      remove: record('remove', (input: { sessionId: string }) => {
        cards.splice(cards.findIndex((one) => one.id === input.sessionId), 1)
        return { removed: true }
      }),
      runNow: record('runNow', () => ({ accepted: true })),
      dismissProposal: record('dismissProposal', () => ({})),
    },
  } as unknown as ContractClient<TimerContract>
  const feed = fakeFeed()
  const backend = new NextAutomations({ timer: async () => timer, stream: () => feed.feed, now: () => now })
  return { backend, feed, calls, count: (name: string) => calls.filter(([one]) => one === name).length }
}

afterEach(() => vi.useRealTimers())

describe('自动化(新后端)', () => {
  it('只认往会话里发话的那种;流程的不算', () => {
    expect(automationOf(card('w', { message: null, workflow: true }))).toBeNull()
    expect(automationOf(card('a', { problems: ['坏了'], missedAt: 7 }))).toMatchObject({ sessionId: 'a', text: '总结', problem: '坏了', missedAt: 7 })
  })

  it('建好的当场就在列表里,不等下一次读', async () => {
    const { backend, count } = rig([card('a')])
    const list = backend.list('work')
    const off = list.subscribe(() => undefined)
    await list.ensure()
    const view = await backend.create.run({ spaceId: 'work', text: '写周报', cron: '0 18 * * 5' })
    expect(view).toMatchObject({ sessionId: 'new', text: '写周报', cron: '0 18 * * 5' })
    expect(list.get().data!.map((one) => one.sessionId)).toEqual(['a', 'new'])
    expect(count('create')).toBe(1)
    off()
    backend.close()
  })

  it('暂停、取消立刻看得见;没成的保持原样', async () => {
    const { backend } = rig([card('a'), card('b')])
    const list = backend.list('work')
    const off = list.subscribe(() => undefined)
    await list.ensure()
    await backend.update.run({ sessionId: 'a', paused: true })
    expect(list.get().data![0]!.paused).toBe(true)
    expect(await backend.update.run({ sessionId: 'gone', paused: true })).toBeUndefined()
    await backend.remove.run({ sessionId: 'a' })
    expect(list.get().data!.map((one) => one.sessionId)).toEqual(['b'])
    off()
    backend.close()
  })

  it('别处改了定时设置就重读;别的设置不管;断线重连也重读', async () => {
    const { backend, feed, count } = rig([card('a')])
    const list = backend.list('work')
    const off = list.subscribe(() => undefined)
    await list.ensure()
    feed.signal('settings.changed', { id: 'model', spaceId: 'work' })
    feed.ready(true)
    await tick()
    expect(count('list')).toBe(1)
    feed.signal('settings.changed', { id: 'timer', spaceId: 'work' })
    await vi.waitFor(() => expect(count('list')).toBe(2))
    feed.ready(false)
    await vi.waitFor(() => expect(count('list')).toBe(3))
    off()
    backend.close()
    expect(feed.listeners()).toBe(0)
  })

  it('到点之后自己重读一次,左栏的下次时间跟着往后走', async () => {
    vi.useFakeTimers()
    const { backend, count } = rig([card('a', { nextAt: 5_000 })])
    const list = backend.list('work')
    const off = list.subscribe(() => undefined)
    await list.ensure()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(count('list')).toBe(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(count('list')).toBe(2)
    off()
    backend.close()
  })
})
