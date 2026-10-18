import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { inboxContract } from '@onething/contract/inbox'
import type { SealedInboxRecord } from '@onething/contract/inbox-records'
import { timerContract } from '@onething/contract/timer'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { buildWorld, type World, type WorldOptions } from '../../../session/__tests__/session-world.js'
import { timerExtension } from '../timer-extension.js'

const MINUTE = 60_000
const START = Date.parse('2026-10-18T03:02:30Z')

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

async function open(options: Partial<WorldOptions> = {}): Promise<World> {
  world = await buildWorld({ extensions: [timerExtension], clock: createManualClock(START), http: true, ...options })
  return world
}

function timerClient(w: World): ContractClient<typeof timerContract> {
  const address = w.address!
  return new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(timerContract)
}

async function setTimers(w: World, timers: ReadonlyArray<{ id: string; cron: string; timezone?: string }>): Promise<void> {
  await w.settings.patch('timer', { timers })
}

type Seen = ['fired' | 'missed', string, number]

async function events(w: World): Promise<Seen[]> {
  return (await w.inbox.read()).flatMap((record: SealedInboxRecord): Seen[] => {
    if (record.type === 'event/received' && record.data.source === 'ext:timer') {
      const payload = record.data.payload as { timerId: string; scheduledAt: number }
      return [['fired', payload.timerId, payload.scheduledAt]]
    }
    if (record.type === 'event/missed' && record.data.source === 'ext:timer') return [['missed', (record.data.payload as { timerId: string }).timerId, record.data.dueAt]]
    return []
  })
}

const at = (iso: string): number => Date.parse(iso)

describe('定时器扩展', () => {
  it('*/5 * * * *(本机时区):推进 10 分钟收到两条 fired,scheduledAt 是整五分、去重键 timerId@scheduledAt;timer.list 的 nextAt 是下一个整五分;inbox.list 分页读得到', async () => {
    const w = await open()
    await setTimers(w, [{ id: 'five', cron: '*/5 * * * *' }])
    const [card] = (await timerClient(w).queries.list({})).timers
    expect(card).toMatchObject({ id: 'five', cron: '*/5 * * * *', timezone: null, problems: [] })
    expect(card.nextAt! > START && card.nextAt! - START <= 5 * MINUTE).toBe(true)
    w.clock.advance(10 * MINUTE)
    const received = (await w.inbox.read()).filter((record) => record.type === 'event/received')
    expect(received).toHaveLength(2)
    for (const record of received) {
      const { scheduledAt } = record.data.payload as { scheduledAt: number }
      expect(record.data).toMatchObject({ source: 'ext:timer', kind: 'fired', payload: { timerId: 'five' }, dedupeKey: `five@${scheduledAt}`, receivedAt: scheduledAt })
      expect(new Date(scheduledAt).getMinutes() % 5).toBe(0)
      expect(scheduledAt % MINUTE).toBe(0)
    }
    const [first, second] = received.map((record) => (record.data.payload as { scheduledAt: number }).scheduledAt)
    expect(first).toBe(card.nextAt)
    expect(second - first).toBe(5 * MINUTE)
    expect((await timerClient(w).queries.list({})).timers[0].nextAt).toBe(second + 5 * MINUTE)
    const inbox = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(inboxContract)
    const page = await inbox.queries.list({ limit: 2 })
    expect(page.items.map((record) => record.type)).toEqual(['ledger/opened', 'event/received'])
    expect(page.nextCursor).toBe(String(page.items[1].seq))
    const rest = await inbox.queries.list({ after: Number(page.nextCursor), limit: 2 })
    expect(rest.items.map((record) => record.seq)).toEqual([received[1].seq])
    expect(rest.nextCursor).toBeNull()
  })

  it('显式时区:0 9 * * * 带 Asia/Shanghai 的下一次到点是上海早上 9 点', async () => {
    const w = await open()
    await setTimers(w, [{ id: 'morning', cron: '0 9 * * *', timezone: 'Asia/Shanghai' }])
    expect((await timerClient(w).queries.list({})).timers).toEqual([{ id: 'morning', cron: '0 9 * * *', timezone: 'Asia/Shanghai', nextAt: at('2026-10-19T01:00:00Z'), problems: [] }])
  })

  it('设置改了当场重排:*/5 换成 */15,旧的到点取消、照新 cron 收', async () => {
    const w = await open()
    await setTimers(w, [{ id: 'tick', cron: '*/5 * * * *', timezone: 'UTC' }])
    expect((await timerClient(w).queries.list({})).timers[0].nextAt).toBe(at('2026-10-18T03:05:00Z'))
    await setTimers(w, [{ id: 'tick', cron: '*/15 * * * *', timezone: 'UTC' }])
    expect((await timerClient(w).queries.list({})).timers[0]).toMatchObject({ cron: '*/15 * * * *', nextAt: at('2026-10-18T03:15:00Z') })
    w.clock.advance(20 * MINUTE)
    expect(await events(w)).toEqual([['fired', 'tick', at('2026-10-18T03:15:00Z')]])
  })

  it('设置里删掉那条定时器:卡片没了,推进时间不再收', async () => {
    const w = await open()
    await setTimers(w, [{ id: 'tick', cron: '*/5 * * * *', timezone: 'UTC' }])
    await setTimers(w, [])
    expect((await timerClient(w).queries.list({})).timers).toEqual([])
    w.clock.advance(60 * MINUTE)
    expect(await events(w)).toEqual([])
  })

  it('停用后推进时间不再收到(两条定时器都取消了)', async () => {
    const w = await open()
    await setTimers(w, [{ id: 'tick', cron: '*/5 * * * *', timezone: 'UTC' }, { id: 'hourly', cron: '0 * * * *', timezone: 'UTC' }])
    w.clock.advance(5 * MINUTE)
    await w.host.deactivate('timer')
    w.clock.advance(120 * MINUTE)
    expect(await events(w)).toEqual([['fired', 'tick', at('2026-10-18T03:05:00Z')]])
  })

  it('重启:停机期间跳过两个到点,重开后账本里多一条 missed(最近那个错过的到点)、不多 fired;再重开一次不重复记;之后照常到点', async () => {
    let w = await open()
    await setTimers(w, [{ id: 'tick', cron: '*/5 * * * *', timezone: 'UTC' }])
    w.clock.advance(10 * MINUTE)
    const fired = [['fired', 'tick', at('2026-10-18T03:05:00Z')], ['fired', 'tick', at('2026-10-18T03:10:00Z')]]
    expect(await events(w)).toEqual(fired)
    w = world = await w.reopen({ offlineMs: 11 * MINUTE })
    expect(w.clock.now()).toBe(at('2026-10-18T03:23:30Z'))
    expect(await events(w)).toEqual([...fired, ['missed', 'tick', at('2026-10-18T03:20:00Z')]])
    w = world = await w.reopen()
    expect(await events(w)).toEqual([...fired, ['missed', 'tick', at('2026-10-18T03:20:00Z')]])
    expect((await timerClient(w).queries.list({})).timers[0].nextAt).toBe(at('2026-10-18T03:25:00Z'))
    w.clock.advance(2 * MINUTE)
    expect(await events(w)).toEqual([...fired, ['missed', 'tick', at('2026-10-18T03:20:00Z')], ['fired', 'tick', at('2026-10-18T03:25:00Z')]])
  })

  it('两条定时器同一个错过的到点:各记一条 missed,载荷带各自的 timerId;再重开不重复', async () => {
    let w = await open()
    await setTimers(w, [{ id: 'a', cron: '*/5 * * * *', timezone: 'UTC' }, { id: 'b', cron: '*/5 * * * *', timezone: 'UTC' }])
    w.clock.advance(5 * MINUTE)
    w = world = await w.reopen({ offlineMs: 6 * MINUTE })
    w = world = await w.reopen()
    const missed = (await w.inbox.read()).filter((record) => record.type === 'event/missed')
    expect(missed.map((record) => [record.data.payload, record.data.dueAt])).toEqual([[{ timerId: 'a' }, at('2026-10-18T03:10:00Z')], [{ timerId: 'b' }, at('2026-10-18T03:10:00Z')]])
  })

  it('有问题的条目:cron 解析不了、时区不认识、id 重复、一年内不会到点 —— 卡片 problems 写明、nextAt 为 null、不排;别的定时器照跑', async () => {
    const w = await open()
    await setTimers(w, [
      { id: 'ok', cron: '*/5 * * * *', timezone: 'UTC' },
      { id: 'broken', cron: '0 3 * *' },
      { id: 'zone', cron: '0 3 * * *', timezone: 'Not/AZone' },
      { id: 'ok', cron: '0 * * * *' },
      { id: 'never', cron: '0 0 30 2 *' },
    ])
    const cards = (await timerClient(w).queries.list({})).timers
    expect(cards.map((card) => [card.id, card.nextAt === null, card.problems.length])).toEqual([['ok', false, 0], ['broken', true, 1], ['zone', true, 1], ['ok', true, 1], ['never', true, 1]])
    expect(cards[1].problems[0]).toMatch(/^cron 解析不了:.*五段/)
    expect(cards[2].problems).toEqual(['时区不认识:Not/AZone'])
    expect(cards[3].problems).toEqual(['id ok 与前面一条重复'])
    expect(cards[4].problems).toEqual(['一年内不会到点'])
    w.clock.advance(60 * MINUTE)
    const seen = await events(w)
    expect(seen).toHaveLength(12)
    expect(seen.every((entry) => entry[0] === 'fired' && entry[1] === 'ok')).toBe(true)
  })

  it('醒来晚了(回调比到点晚 12 分钟):照记这一次 fired,中间跳过的到点只记一条 missed,然后从现在起排,不连发', async () => {
    const base = createManualClock(START)
    const late: ManualClock = { ...base, setTimeout: (callback, ms) => base.setTimeout(callback, ms + 12 * MINUTE) }
    const w = await open({ clock: late })
    await setTimers(w, [{ id: 'tick', cron: '*/5 * * * *', timezone: 'UTC' }])
    w.clock.advance(20 * MINUTE)
    expect(await events(w)).toEqual([['fired', 'tick', at('2026-10-18T03:05:00Z')], ['missed', 'tick', at('2026-10-18T03:15:00Z')]])
    w.clock.advance(10 * MINUTE)
    expect(await events(w)).toEqual([
      ['fired', 'tick', at('2026-10-18T03:05:00Z')], ['missed', 'tick', at('2026-10-18T03:15:00Z')],
      ['fired', 'tick', at('2026-10-18T03:20:00Z')], ['missed', 'tick', at('2026-10-18T03:30:00Z')],
    ])
  })
})
