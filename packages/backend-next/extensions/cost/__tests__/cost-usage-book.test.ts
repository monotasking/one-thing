import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { costContract, type CostUsage, type CostUsageGrouping, type CostUsageTotals } from '@onething/contract/cost'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { Client, Transport } from '@onething/client-next/client-next'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { createStderrLogger } from '@onething/backend-next/logging'
import { Sessions } from '@onething/backend-next/session'
import { assembleBackend, type Backend } from '../../../backend.js'
import { autoTitleExtension } from '../../auto-title/auto-title-extension.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { costExtension } from '../cost-extension.js'
import { COST_USAGE_FILE, type CostUsageFile } from '../cost-usage-book.js'
import { localDayOf } from '../cost-usage-days.js'

const DAY = 24 * 60 * 60_000
const START = Date.parse('2026-10-18T12:00:00Z')
const REBUILD_WARNING = 'cost usage rebuilding from every session ledger'
const SIX_USD = { inputTokens: 1_000_000, outputTokens: 500_000, cachedInputTokens: 250_000, reasoningTokens: 100_000 }

interface Opened {
  readonly backend: Backend
  readonly clock: ManualClock
  readonly fake: FakeProviderExports['provider']
  usage(input: { from?: string; to?: string; by: CostUsageGrouping; spaceId?: string }): Promise<CostUsage>
  warnings(): Array<Record<string, unknown>>
}

type ChatSession = Awaited<ReturnType<Backend['sessions']['create']>>

let root: string
const live: Backend[] = []

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-cost-usage-'))
})
afterEach(async () => {
  for (const backend of live.splice(0)) await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const usageFile = (): string => path.join(root, 'store', 'ext', 'cost', 'derived', COST_USAGE_FILE)

async function open(clock: ManualClock = createManualClock(START)): Promise<Opened> {
  const lines: string[] = []
  const backend = await assembleBackend({
    storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, costExtension, autoTitleExtension],
    defaults: { providerId: 'fake', modelId: 'fake-counted' }, clock, log: createStderrLogger('test', (line) => { lines.push(line) }),
  })
  live.push(backend)
  const address = backend.address()!
  const client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(costContract)
  return {
    backend, clock, fake: (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider,
    usage: (input) => client.queries.usage(input),
    warnings: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.level === 'warn'),
  }
}

async function close(opened: Opened): Promise<void> {
  live.splice(live.indexOf(opened.backend), 1)
  await opened.backend.dispose()
}

type FakeScriptedResponse = Parameters<FakeProviderExports['provider']['script']>[0][number]

function answer(text: string): FakeScriptedResponse {
  return { parts: [{ kind: 'text', text }], usage: SIX_USD }
}

async function say(opened: Opened, session: ChatSession, text: string): Promise<void> {
  await session.send({ text })
  await session.idle()
  await opened.backend.host.settled()
}

function sixUsdTimes(requests: number): CostUsageTotals {
  return { requests, inputTokens: requests * 1_000_000, outputTokens: requests * 500_000, cachedInputTokens: requests * 250_000, reasoningTokens: requests * 100_000, usd: requests * 6, unpriced: 0 }
}

async function readings(opened: Opened): Promise<Record<CostUsageGrouping, CostUsage>> {
  return { day: await opened.usage({ by: 'day' }), model: await opened.usage({ by: 'model' }), provider: await opened.usage({ by: 'provider' }), space: await opened.usage({ by: 'space' }) }
}

const costRecordsOf = (records: readonly SealedSessionRecord[]): SealedSessionRecord[] => records.filter((r) => r.type === 'ext/cost/request')

describe('跨会话按日用量(cost.usage 与 usage.json)', () => {
  it('不在会话里的请求也算进 cost.usage,按空间、模型、天各归各的;重开以后还在,删了 usage.json 重建不受影响;会话的读数不变', async () => {
    const w = await open()
    const session = await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    w.fake.script([answer('会话里'), answer('标题'), answer('借的一'), answer('借的二')])
    await say(w, session, '你好')
    const inSessions = await w.usage({ by: 'day' })
    const borrow = (): Promise<unknown> => w.backend.models.complete(
      { providerId: 'fake', modelId: 'fake-counted', system: '', messages: [{ id: 'm', role: 'user', content: [{ kind: 'text', text: '借一下' }] }], purpose: 'ext:lender' },
      { sessionId: '', spaceId: 'default', runId: null, providerId: 'fake', signal: new AbortController().signal, log: w.backend.log },
    )
    await Promise.all([borrow(), borrow()])
    await w.backend.host.settled()
    const all = sixUsdTimes(inSessions.total.requests + 2)
    expect((await readings(w)).day).toEqual({ rows: [{ key: localDayOf(START), ...all }], total: all })
    expect((await readings(w)).model.total).toEqual(all)
    expect((await w.usage({ by: 'space', spaceId: 'default' })).total).toEqual(all)
    expect(costRecordsOf(await session.records())).toHaveLength(inSessions.total.requests)
    await close(w)
    await fs.rm(usageFile())
    expect((await (await open()).usage({ by: 'provider' })).total).toEqual(all)
  })

  it('两个会话同时各聊两轮(fake-counted 有单价),连同两次自动标题共六条 ext/cost/request:by model / provider / day 各一行,数字是六条之和(含缓存与推理 token);usage.json 是 version 2、一天一格先按空间再按 providerId/modelId 分、游标指到各会话的最后一笔之后', async () => {
    const w = await open()
    const sessions = [await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } }), await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })]
    w.fake.script(Array.from({ length: 6 }, (_, i) => answer(`答${i}`)))
    await Promise.all(sessions.map(async (session, i) => {
      await say(w, session, `会话${i}第一句`)
      await say(w, session, `会话${i}第二句`)
    }))
    const costs = (await Promise.all(sessions.map(async (session) => costRecordsOf(await session.records())))).flat()
    expect(costs.map((r) => (r.data as { purpose: string }).purpose).sort()).toEqual(['title', 'title', 'turn', 'turn', 'turn', 'turn'])
    const total = sixUsdTimes(6)
    expect(total.usd).toBe(36)
    const today = localDayOf(START)
    expect(await w.usage({ by: 'model' })).toEqual({ rows: [{ key: 'fake/fake-counted', ...total }], total })
    expect(await w.usage({ by: 'provider' })).toEqual({ rows: [{ key: 'fake', ...total }], total })
    expect(await w.usage({ by: 'day' })).toEqual({ rows: [{ key: today, ...total }], total })
    expect(await w.usage({ by: 'space' })).toEqual({ rows: [{ key: 'default', ...total }], total })

    const file = JSON.parse(await fs.readFile(usageFile(), 'utf8')) as CostUsageFile
    expect(file.version).toBe(2)
    expect(file.days).toEqual({ [today]: { default: { 'fake/fake-counted': total } } })
    expect(Object.keys(file.throughSessions).sort()).toEqual(sessions.map((s) => s.id).sort())
    for (const session of sessions) expect(file.throughSessions[session.id]).toBeGreaterThanOrEqual(costRecordsOf(await session.records()).at(-1)!.seq)
    expect(w.warnings()).toEqual([expect.objectContaining({ msg: REBUILD_WARNING, reason: 'missing' })])
  })

  it('按空间:两个空间各聊一轮(连自动标题各两条),by space 两行、按空间 id 升序;给了 spaceId 只算那个空间的(哪种分法都一样);没用过的空间是空表', async () => {
    const w = await open()
    await w.backend.spaces.create({ id: 'work', name: '工作' })
    await w.backend.spaces.create({ id: 'idle', name: '闲着' })
    w.fake.script(Array.from({ length: 4 }, (_, i) => answer(`答${i}`)))
    await say(w, await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } }), '家里的一句')
    await say(w, await w.backend.sessions.create({ spaceId: 'work', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } }), '公司的一句')
    const each = sixUsdTimes(2)
    expect(await w.usage({ by: 'space' })).toEqual({ rows: [{ key: 'default', ...each }, { key: 'work', ...each }], total: sixUsdTimes(4) })
    expect(await w.usage({ by: 'model', spaceId: 'work' })).toEqual({ rows: [{ key: 'fake/fake-counted', ...each }], total: each })
    expect(await w.usage({ by: 'space', spaceId: 'default' })).toEqual({ rows: [{ key: 'default', ...each }], total: each })
    expect(await w.usage({ by: 'day', spaceId: 'idle' })).toEqual({ rows: [], total: sixUsdTimes(0) })
  })

  it('日期是记录时间的本机日子:推进一天再聊,by day 两行按日期升序;from / to 两端都含;缺省是到今天为止的 30 天(今天算一天)', async () => {
    const w = await open()
    const session = await w.backend.sessions.create({ title: '日期', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    w.fake.script([answer('一'), answer('二'), answer('三')])
    await say(w, session, '第一天')
    const first = localDayOf(w.clock.now())
    w.clock.advance(DAY)
    await say(w, session, '第二天')
    await say(w, session, '第二天又一句')
    const second = localDayOf(w.clock.now())
    expect(second > first).toBe(true)
    const both = { rows: [{ key: first, ...sixUsdTimes(1) }, { key: second, ...sixUsdTimes(2) }], total: sixUsdTimes(3) }
    expect(await w.usage({ by: 'day' })).toEqual(both)
    expect(await w.usage({ by: 'day', from: second })).toEqual({ rows: [{ key: second, ...sixUsdTimes(2) }], total: sixUsdTimes(2) })
    expect(await w.usage({ by: 'day', to: first })).toEqual({ rows: [{ key: first, ...sixUsdTimes(1) }], total: sixUsdTimes(1) })
    expect(await w.usage({ by: 'model', from: first, to: first })).toEqual({ rows: [{ key: 'fake/fake-counted', ...sixUsdTimes(1) }], total: sixUsdTimes(1) })
    expect(await w.usage({ by: 'day', from: second, to: first })).toEqual({ rows: [], total: sixUsdTimes(0) })
    w.clock.advance(28 * DAY)
    expect(await w.usage({ by: 'day' })).toEqual(both)
    w.clock.advance(DAY)
    expect(await w.usage({ by: 'day' })).toEqual({ rows: [{ key: second, ...sixUsdTimes(2) }], total: sixUsdTimes(2) })
    await expect(w.usage({ by: 'day', from: '10-18' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('usage.json 在时重开只补 lastSeq 比游标新的会话:换回一份「甲还差一轮、乙已折完、丙还没出现」时的 usage.json,重开后只读了甲与丙的账本(丙从 seq 0 折起),乙一次都没开;三种读数与原来逐格相等', async () => {
    const w = await open()
    const [a, b] = [await w.backend.sessions.create({ title: '甲', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } }), await w.backend.sessions.create({ title: '乙', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })]
    w.fake.script(Array.from({ length: 5 }, (_, i) => answer(`答${i}`)))
    await say(w, b, '乙一')
    await say(w, b, '乙二')
    await say(w, a, '甲一')
    expect((await w.usage({ by: 'model' })).total).toEqual(sixUsdTimes(3))
    const snapshot = await fs.readFile(usageFile(), 'utf8')
    expect((JSON.parse(snapshot) as CostUsageFile).throughSessions[b.id]).toBe((await b.records()).at(-1)!.seq)
    await say(w, a, '甲二')
    const c = await w.backend.sessions.create({ title: '丙', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await say(w, c, '丙一')
    const before = await readings(w)
    expect(before.model.total).toEqual(sixUsdTimes(5))
    await close(w)

    await fs.writeFile(usageFile(), snapshot)
    const reads = vi.spyOn(Sessions.prototype, 'readLedger')
    const reopened = await open(createManualClock(w.clock.now()))
    expect(await readings(reopened)).toEqual(before)
    expect(reads.mock.calls.map(([id, options]) => [id, options?.after])).toEqual(expect.arrayContaining([[a.id, (JSON.parse(snapshot) as CostUsageFile).throughSessions[a.id]], [c.id, 0]]))
    expect(new Set(reads.mock.calls.map(([id]) => id))).toEqual(new Set([a.id, c.id]))
    reads.mockRestore()
    const file = JSON.parse(await fs.readFile(usageFile(), 'utf8')) as CostUsageFile
    for (const session of [a, b, c]) expect(file.throughSessions[session.id]).toBe((await session.records()).at(-1)!.seq)
    expect(reopened.warnings()).toEqual([])

    await close(reopened)
    const quiet = vi.spyOn(Sessions.prototype, 'readLedger')
    const third = await open(createManualClock(w.clock.now()))
    expect(await readings(third)).toEqual(before)
    expect(quiet).not.toHaveBeenCalled()
    quiet.mockRestore()
  })

  it('usage.json 不在时重开(B32):启动时一本会话账都不开、不读(之前是在后台把列出的每一本打开重建);第一次 cost.usage 才把列出的会话从 seq 0 折一遍,读数与删前逐格相等', async () => {
    const w = await open()
    const sessions = [await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } }), await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } }), await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })]
    w.fake.script(Array.from({ length: 6 }, (_, i) => answer(`答${i}`)))
    for (const session of sessions) await say(w, session, '一句')
    const before = await readings(w)
    await close(w)

    await fs.rm(usageFile())
    const opens = vi.spyOn(Sessions.prototype, 'open')
    const reads = vi.spyOn(Sessions.prototype, 'readLedger')
    try {
      const reopened = await open(createManualClock(w.clock.now()))
      await reopened.backend.host.settled()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(reopened.warnings()).toEqual([expect.objectContaining({ msg: REBUILD_WARNING, reason: 'missing' })])
      expect([opens.mock.calls.length, reads.mock.calls.length]).toEqual([0, 0])
      expect(await readings(reopened)).toEqual(before)
      expect(new Set(reads.mock.calls.map(([id]) => id))).toEqual(new Set(sessions.map((session) => session.id)))
    } finally {
      opens.mockRestore()
      reads.mockRestore()
    }
  })

  it('usage.json 删了之后重开:记一行 warn(reason missing),第一次查询时把列出的每个会话从 seq 0 折一遍,三种读数与删前逐格相等,重建出的文件与删前那份相同', async () => {
    const w = await open()
    const [a, b] = [await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } }), await w.backend.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })]
    w.fake.script(Array.from({ length: 5 }, (_, i) => answer(`答${i}`)))
    await say(w, a, '甲一')
    await say(w, a, '甲二')
    await say(w, b, '乙一')
    const before = await readings(w)
    expect(before.model.total).toEqual(sixUsdTimes(5))
    await close(w)
    const kept = JSON.parse(await fs.readFile(usageFile(), 'utf8')) as CostUsageFile

    await fs.rm(usageFile())
    const reopened = await open(createManualClock(w.clock.now()))
    expect(reopened.warnings()).toEqual([expect.objectContaining({ msg: REBUILD_WARNING, reason: 'missing' })])
    expect(await readings(reopened)).toEqual(before)
    expect(JSON.parse(await fs.readFile(usageFile(), 'utf8'))).toEqual(kept)
  })

  it('usage.json 写坏(不是 JSON)、版本不对、形状不对:各记一行 warn(reason unreadable / version / unreadable),重建后读数与写坏前逐格相等,之后照常累计', async () => {
    const w = await open()
    const session = await w.backend.sessions.create({ title: '坏', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    w.fake.script([answer('一'), answer('二')])
    await say(w, session, '一')
    await say(w, session, '二')
    const before = await readings(w)
    expect(before.model.total).toEqual(sixUsdTimes(2))
    await close(w)

    for (const [content, reason] of [['{"version": 1, "days": ', 'unreadable'], [JSON.stringify({ version: 3, days: {}, throughSessions: {} }), 'version'], [JSON.stringify({ version: 2, days: [] }), 'unreadable']] as const) {
      await fs.writeFile(usageFile(), content)
      const reopened = await open(createManualClock(w.clock.now()))
      expect(reopened.warnings()).toEqual([expect.objectContaining({ msg: REBUILD_WARNING, reason })])
      expect(await readings(reopened)).toEqual(before)
      expect((JSON.parse(await fs.readFile(usageFile(), 'utf8')) as CostUsageFile).version).toBe(2)
      await close(reopened)
    }

    const last = await open(createManualClock(w.clock.now()))
    last.fake.script([answer('三')])
    await say(last, await last.backend.sessions.open(session.id), '三')
    expect((await last.usage({ by: 'model' })).total).toEqual(sixUsdTimes(3))
  })
})
