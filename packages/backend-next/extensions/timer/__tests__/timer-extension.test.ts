import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { inboxContract } from '@onething/contract/inbox'
import type { SealedInboxRecord } from '@onething/contract/inbox-records'
import type { JobState } from '@onething/contract/job-fold'
import type { Workflow } from '@onething/contract/job-records'
import { timerContract } from '@onething/contract/timer'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { buildWorld, type World, type WorldOptions } from '../../../session/__tests__/session-world.js'
import { timerExtension } from '../timer-extension.js'
import { TIMER_JOBS_FILE } from '../timer-jobs.js'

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

async function setTimers(w: World, timers: ReadonlyArray<{ id: string; cron: string; timezone?: string; workflow?: Workflow; input?: Record<string, unknown> }>): Promise<void> {
  await w.settings.patch('timer', { timers }, 'default')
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

const stateFile = (w: World, spaceId = 'default'): string => path.join(w.root, 'store', 'spaces', spaceId, 'ext', 'timer', 'derived', TIMER_JOBS_FILE)

async function readState(w: World, spaceId = 'default'): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(stateFile(w, spaceId), 'utf8'))
  } catch {
    return null
  }
}

const SUMMARY: Workflow = { id: 'morning-summary', start: 'sum', nodes: { sum: { kind: 'call', prompt: '总结{{input.topic}}:{{input.timerId}} @ {{input.scheduledAt}}', next: null } } }

async function waitFor(condition: () => Promise<boolean>, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function timerJobs(w: World): Promise<JobState[]> {
  const states = await Promise.all(w.jobs.list({ limit: 200 }).items.map(async (card) => (await w.jobs.get(card.id)).job))
  const scheduledAtOf = (job: JobState): number => (job.input as { scheduledAt: number }).scheduledAt
  return states.filter((job) => job.by === 'ext:timer').sort((a, b) => scheduledAtOf(a) - scheduledAtOf(b))
}

async function waitCompletedJobs(w: World, count: number): Promise<JobState[]> {
  await waitFor(async () => (await timerJobs(w)).filter((job) => job.status === 'completed').length === count)
  return timerJobs(w)
}

describe('定时器扩展', () => {
  it('*/5 * * * *(本机时区):推进 10 分钟收到两条 fired,scheduledAt 是整五分、去重键 <空间>/timerId@scheduledAt、载荷带 spaceId;timer.list 的 nextAt 是下一个整五分;inbox.list 分页读得到', async () => {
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
      expect(record.data).toMatchObject({ source: 'ext:timer', kind: 'fired', payload: { timerId: 'five', spaceId: 'default' }, dedupeKey: `default/five@${scheduledAt}`, receivedAt: scheduledAt })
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
    expect((await timerClient(w).queries.list({})).timers).toEqual([{ id: 'morning', cron: '0 9 * * *', timezone: 'Asia/Shanghai', nextAt: at('2026-10-19T01:00:00Z'), problems: [], workflow: false, lastJobId: null, message: null, proposal: null, paused: false, missedAt: null }])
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
    expect(missed.map((record) => [record.data.payload, record.data.dueAt])).toEqual([[{ timerId: 'a', spaceId: 'default' }, at('2026-10-18T03:10:00Z')], [{ timerId: 'b', spaceId: 'default' }, at('2026-10-18T03:10:00Z')]])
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

  it('T11 配了 workflow(单 call 节点)的 */5 推进 10 分钟起两个 Job 各自 completed:输入 = 设置的 input 加 timerId、scheduledAt,标题「定时 <id> @ <ISO>」,prompt 渲染了 scheduledAt;没配 workflow 的只落 fired 不起 Job;timer.list 卡片带 workflow 与 lastJobId', async () => {
    const w = await open()
    await setTimers(w, [{ id: 'five', cron: '*/5 * * * *', timezone: 'UTC', workflow: SUMMARY, input: { topic: '早报' } }, { id: 'plain', cron: '*/5 * * * *', timezone: 'UTC' }])
    w.clock.advance(10 * MINUTE)
    const due = [at('2026-10-18T03:05:00Z'), at('2026-10-18T03:10:00Z')]
    const jobs = await waitCompletedJobs(w, 2)
    expect(jobs.map((job) => [job.workflowId, job.title, job.input])).toEqual(due.map((scheduledAt) => ['morning-summary', `定时 five @ ${new Date(scheduledAt).toISOString()}`, { topic: '早报', timerId: 'five', scheduledAt }]))
    expect(jobs.map((job) => job.outputs.sum)).toEqual(due.map((scheduledAt) => `echo(1): 总结早报:five @ ${scheduledAt}`))
    expect((await events(w)).filter((entry) => entry[1] === 'plain')).toEqual(due.map((scheduledAt) => ['fired', 'plain', scheduledAt]))
    expect((await timerClient(w).queries.list({})).timers.map((card) => [card.id, card.workflow, card.lastJobId])).toEqual([['five', true, jobs[1].id], ['plain', false, null]])
    await w.host.deactivate('timer')
    expect((await timerJobs(w)).map((job) => job.id)).toEqual(jobs.map((job) => job.id))
  })

  it('T11 missed 不起 Job:停机跳过两个到点,重开后账本多一条 missed,Job 还是停机前那一个', async () => {
    let w = await open()
    await setTimers(w, [{ id: 'five', cron: '*/5 * * * *', timezone: 'UTC', workflow: SUMMARY }])
    w.clock.advance(5 * MINUTE)
    const [before] = await waitCompletedJobs(w, 1)
    w = world = await w.reopen({ offlineMs: 11 * MINUTE })
    expect(await events(w)).toEqual([['fired', 'five', at('2026-10-18T03:05:00Z')], ['missed', 'five', at('2026-10-18T03:15:00Z')]])
    expect((await timerJobs(w)).map((job) => job.id)).toEqual([before.id])
  })

  it('T11 重启:已起过 Job 的 fired 不重起(派生游标);停用期间落账、还没起 Job 的 fired 重开后补起一个;到点时同一条 fired 去重,不再起第二个', async () => {
    let w = await open()
    await setTimers(w, [{ id: 'five', cron: '*/5 * * * *', timezone: 'UTC', workflow: SUMMARY }])
    w.clock.advance(10 * MINUTE)
    const first = await waitCompletedJobs(w, 2)
    w = world = await w.reopen()
    expect((await timerJobs(w)).map((job) => job.id)).toEqual(first.map((job) => job.id))
    await w.host.deactivate('timer')
    const pending = at('2026-10-18T03:15:00Z')
    await w.inbox.receive('ext:timer', 'fired', { timerId: 'five', scheduledAt: pending, spaceId: 'default' }, { dedupeKey: `default/five@${pending}` })
    w = world = await w.reopen()
    const after = await waitCompletedJobs(w, 3)
    expect(after.slice(0, 2).map((job) => job.id)).toEqual(first.map((job) => job.id))
    expect(after[2].input).toEqual({ timerId: 'five', scheduledAt: pending })
    w.clock.advance(5 * MINUTE)
    expect((await events(w)).filter((entry) => entry[2] === pending)).toEqual([['fired', 'five', pending]])
    await w.host.deactivate('timer')
    expect(await timerJobs(w)).toHaveLength(3)
  })

  it('T11 起了 Job 但游标没来得及写就断电(把这个空间的 jobs.json 退回到最后一条 fired 之前):重开后同一条 fired 不再多起一个 Job,lastJobId 仍指那个 Job', async () => {
    let w = await open()
    await setTimers(w, [{ id: 'five', cron: '*/5 * * * *', timezone: 'UTC', workflow: SUMMARY }])
    w.clock.advance(10 * MINUTE)
    const first = await waitCompletedJobs(w, 2)
    await w.host.deactivate('timer')
    const fired = (await w.inbox.read()).filter((record) => record.type === 'event/received' && record.data.source === 'ext:timer')
    const { since } = (await readState(w)) as { since: number }
    await fs.writeFile(stateFile(w), JSON.stringify({ since, throughSeq: fired[0].seq, lastJobIds: { five: first[0].id } }))
    w = world = await w.reopen()
    await waitFor(async () => ((await readState(w)) as { throughSeq: number } | null)?.throughSeq === fired[1].seq)
    expect(await readState(w)).toEqual({ since, throughSeq: fired[1].seq, lastJobIds: { five: first[1].id } })
    expect((await timerJobs(w)).map((job) => job.id)).toEqual(first.map((job) => job.id))
    expect((await timerClient(w).queries.list({})).timers[0].lastJobId).toBe(first[1].id)
  })

  it('T11 派生游标 jobs.json 删了:重开从收件账本最新一条之后起(since 与 throughSeq 都是它),以前的 fired 不回放;之后到点照常起 Job', async () => {
    let w = await open()
    await setTimers(w, [{ id: 'five', cron: '*/5 * * * *', timezone: 'UTC', workflow: SUMMARY }])
    w.clock.advance(10 * MINUTE)
    await waitCompletedJobs(w, 2)
    await w.host.deactivate('timer')
    await fs.rm(stateFile(w))
    w = world = await w.reopen()
    expect(await timerJobs(w)).toHaveLength(2)
    const latest = (await w.inbox.read()).at(-1)!.seq
    expect(await readState(w)).toEqual({ since: latest, throughSeq: latest, lastJobIds: {} })
    w.clock.advance(5 * MINUTE)
    const jobs = await waitCompletedJobs(w, 3)
    expect(jobs[2].input).toEqual({ timerId: 'five', scheduledAt: at('2026-10-18T03:15:00Z') })
    expect((await timerClient(w).queries.list({})).timers[0].lastJobId).toBe(jobs[2].id)
  })

  it('状态按空间:每个空间一份 spaces/<id>/ext/timer/derived/jobs.json;删空间状态跟着没了;同一个 id 再建不继承旧的 lastJobId,停机再开也不按旧的 fired 补 missed', async () => {
    let w = await open()
    const timers = [{ id: 'five', cron: '*/5 * * * *', timezone: 'UTC', workflow: SUMMARY }]
    await w.spaces.create({ id: 'work', name: '工作' })
    await w.settings.patch('timer', { timers }, 'work')
    w.clock.advance(10 * MINUTE)
    const first = await waitCompletedJobs(w, 2)
    expect(first.map((job) => job.spaceId)).toEqual(['work', 'work'])
    expect(await readState(w, 'work')).toMatchObject({ lastJobIds: { five: first[1].id } })
    expect(await readState(w)).toMatchObject({ lastJobIds: {} })
    await w.spaces.delete('work')
    expect(await readState(w, 'work')).toBeNull()

    w.clock.advance(MINUTE)
    await w.spaces.create({ id: 'work', name: '又一个工作' })
    await w.settings.patch('timer', { timers }, 'work')
    expect((await timerClient(w).queries.list({ spaceId: 'work' })).timers[0].lastJobId).toBeNull()
    const latest = (await w.inbox.read()).at(-1)!.seq
    expect(await readState(w, 'work')).toEqual({ since: latest, throughSeq: latest, lastJobIds: {} })
    w = world = await w.reopen({ offlineMs: 11 * MINUTE })
    expect((await w.inbox.read()).filter((record) => record.type === 'event/missed')).toEqual([])
    expect((await timerClient(w).queries.list({ spaceId: 'work' })).timers[0].lastJobId).toBeNull()
    expect(await timerJobs(w)).toHaveLength(2)
  })

  it('旧的共享状态文件 ext/timer/derived/jobs.json 不读、激活时删掉:缺省空间从收件账本最新一条之后起,lastJobId 为空', async () => {
    let w = await open()
    await setTimers(w, [{ id: 'five', cron: '*/5 * * * *', timezone: 'UTC', workflow: SUMMARY }])
    await w.host.deactivate('timer')
    const legacy = path.join(w.root, 'store', 'ext', 'timer', 'derived', TIMER_JOBS_FILE)
    await fs.mkdir(path.dirname(legacy), { recursive: true })
    await fs.writeFile(legacy, JSON.stringify({ throughSeq: 0, lastJobIds: { 'default/five': 'old-job' } }))
    await fs.rm(stateFile(w))
    w = world = await w.reopen()
    expect(await fs.access(legacy).then(() => true, () => false)).toBe(false)
    expect((await timerClient(w).queries.list({})).timers[0].lastJobId).toBeNull()
  })
})
