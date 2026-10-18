import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SealedInboxRecord } from '@onething/contract/inbox-records'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { createStderrLogger } from '@onething/backend-next/logging'
import { Storage } from '@onething/backend-next/storage'
import { dedupeSlot, foldInbox, foldInboxRecord } from '../inbox-fold.js'
import { Inbox } from '../inbox-ledger.js'

const DAY = 24 * 60 * 60 * 1000

let root: string
let clock: ManualClock
let storage: Storage
let inbox: Inbox
let logLines: string[]

async function openInbox(): Promise<Inbox> {
  const log = createStderrLogger('test', (line) => { logLines.push(line) })
  storage = new Storage({ root: path.join(root, 'store'), log, now: () => clock.now() })
  await storage.ensureLayout()
  return Inbox.open(storage, { clock, log })
}

async function reopen(): Promise<void> {
  await inbox.close()
  inbox = await openInbox()
}

const ledgerLines = async (): Promise<Record<string, unknown>[]> =>
  (await fs.readFile(path.join(root, 'store', 'inbox', 'ledger.jsonl'), 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>)

const keyedReceived = (seq: number, dedupeKey: string): SealedInboxRecord => ({
  seq, time: seq, type: 'event/received', data: { id: `e-${seq}`, source: 'ext:mail', kind: 'message', payload: null, receivedAt: seq, dedupeKey },
})

const shape = (records: readonly SealedInboxRecord[]): Array<[number, string]> => records.map((record) => [record.seq, record.type])

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-inbox-'))
  clock = createManualClock(Date.parse('2026-10-18T00:00:00Z'))
  logLines = []
  inbox = await openInbox()
})
afterEach(async () => {
  await inbox.close()
  await fs.rm(root, { recursive: true, force: true })
})

describe('收件账本', () => {
  it('receive 落进 inbox/ledger.jsonl:第一条是 ledger/opened { ledger: inbox, version: 1 }(应用级的账不带 id),event/received 带 uuid、来源、种类、载荷、注入时钟的 receivedAt,与 seq / time', async () => {
    clock.advance(5)
    const received = await inbox.receive('ext:mail', 'message', { from: 'a', text: 'hi' })
    expect(received).toMatchObject({ seq: 2, time: clock.now(), type: 'event/received', data: { source: 'ext:mail', kind: 'message', payload: { from: 'a', text: 'hi' }, receivedAt: clock.now() } })
    expect(received.data.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect('dedupeKey' in received.data).toBe(false)
    const lines = await ledgerLines()
    expect(lines[0]).toEqual({ seq: 1, time: clock.now() - 5, type: 'ledger/opened', data: { ledger: 'inbox', version: 1 } })
    expect(lines[1]).toEqual(received)
    expect(shape(await inbox.read())).toEqual([[1, 'ledger/opened'], [2, 'event/received']])
  })

  it('dedupeKey:同来源同键只落一条,第二次答已有那条;不同来源同键各落各的;不带键的不去重;重开账本后照样认得', async () => {
    const first = await inbox.receive('ext:mail', 'message', { n: 1 }, { dedupeKey: 'm-1' })
    clock.advance(10)
    const again = await inbox.receive('ext:mail', 'message', { n: 2 }, { dedupeKey: 'm-1' })
    expect(again).toEqual(first)
    const other = await inbox.receive('ext:chat', 'message', { n: 3 }, { dedupeKey: 'm-1' })
    expect(other.seq).toBe(first.seq + 1)
    const plainA = await inbox.receive('ext:mail', 'message', { n: 4 })
    const plainB = await inbox.receive('ext:mail', 'message', { n: 4 })
    expect(plainB.seq).toBe(plainA.seq + 1)
    await reopen()
    expect(await inbox.receive('ext:mail', 'message', { n: 5 }, { dedupeKey: 'm-1' })).toEqual(first)
    expect((await inbox.read()).filter((record) => record.type === 'event/received')).toHaveLength(4)
  })

  it('missed 落一条 event/missed { source, kind, dueAt, noticedAt = 注入时钟的现在 };给了载荷就带 payload,没给就没有这一格', async () => {
    clock.advance(1000)
    const missed = await inbox.missed('ext:cron', 'fired', clock.now() - 300)
    expect(missed).toMatchObject({ seq: 2, type: 'event/missed', data: { source: 'ext:cron', kind: 'fired', dueAt: clock.now() - 300, noticedAt: clock.now() } })
    expect('payload' in missed.data).toBe(false)
    const withPayload = await inbox.missed('ext:cron', 'fired', clock.now() - 60, { timerId: 'daily' })
    expect(withPayload.data).toEqual({ source: 'ext:cron', kind: 'fired', dueAt: clock.now() - 60, noticedAt: clock.now(), payload: { timerId: 'daily' } })
    expect((await ledgerLines()).slice(1)).toEqual([missed, withPayload])
  })

  it('read:after 从某个 seq 之后读;归档之后 throughSeq 及以前的 received / missed 不再读出,ledger/opened 与 event/archived 照列,文件不改写;重开后照样跳过', async () => {
    await inbox.receive('ext:mail', 'message', 1)
    await inbox.missed('ext:cron', 'fired', 0)
    await inbox.receive('ext:mail', 'message', 2)
    expect(shape(await inbox.read({ after: 2 }))).toEqual([[3, 'event/missed'], [4, 'event/received']])
    clock.advance(31 * DAY)
    const archived = await inbox.archiveThrough(3, clock.now())
    expect(archived).toMatchObject({ seq: 5, type: 'event/archived', data: { throughSeq: 3, reason: 'all-waiters-passed' } })
    expect(shape(await inbox.read())).toEqual([[1, 'ledger/opened'], [4, 'event/received'], [5, 'event/archived']])
    expect(shape(await inbox.read({ after: 3 }))).toEqual([[4, 'event/received'], [5, 'event/archived']])
    expect(await ledgerLines()).toHaveLength(5)
    await reopen()
    expect(shape(await inbox.read())).toEqual([[1, 'ledger/opened'], [4, 'event/received'], [5, 'event/archived']])
  })

  it('archiveThrough 只归档 seq 之前(含)且早于 now − 30 天的那一段,落账的 throughSeq 取满足两条的最大 seq;没有就不写;归档过的去重键不再挡新的', async () => {
    const start = clock.now()
    await inbox.receive('ext:mail', 'message', 'old-1', { dedupeKey: 'k' })
    await inbox.missed('ext:cron', 'fired', start)
    clock.advance(20 * DAY)
    await inbox.receive('ext:mail', 'message', 'newer')
    clock.advance(11 * DAY)
    expect(await inbox.archiveThrough(1, clock.now())).toBeNull()
    expect((await inbox.archiveThrough(2, clock.now()))?.data.throughSeq).toBe(2)
    expect((await inbox.archiveThrough(10, clock.now()))?.data.throughSeq).toBe(3)
    expect(await inbox.archiveThrough(10, clock.now())).toBeNull()
    expect(await inbox.archiveThrough(10, start + 30 * DAY)).toBeNull()
    expect((await ledgerLines()).filter((line) => line.type === 'event/archived').map((line) => (line.data as { throughSeq: number }).throughSeq)).toEqual([2, 3])
    const reused = await inbox.receive('ext:mail', 'message', 'old-2', { dedupeKey: 'k' })
    expect(reused).toMatchObject({ seq: 7, data: { payload: 'old-2', dedupeKey: 'k' } })
    clock.advance(20 * DAY)
    expect((await inbox.archiveThrough(10, clock.now()))?.data.throughSeq).toBe(4)
  })

  it('onAppended 每条追加同步通知(await 回来时已收到,与账本逐条相同,去重命中不通知);监听者抛错只记一行 warn,不挡账本与别的监听者;退订后不再收到', async () => {
    const seen: SealedInboxRecord[] = []
    inbox.onAppended(() => { throw new Error('监听者抛了') })
    const off = inbox.onAppended((record) => { seen.push(record) })
    const received = await inbox.receive('ext:mail', 'message', 'a', { dedupeKey: 'x' })
    expect(seen).toEqual([received])
    await inbox.receive('ext:mail', 'message', 'a', { dedupeKey: 'x' })
    const missed = await inbox.missed('ext:cron', 'fired', 1)
    clock.advance(31 * DAY)
    const archived = await inbox.archiveThrough(3, clock.now())
    expect(seen).toEqual([received, missed, archived])
    expect(seen).toEqual((await ledgerLines()).slice(1))
    const warns = logLines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.level === 'warn' && row.msg === 'inbox listener failed')
    expect(warns).toHaveLength(3)
    off()
    await inbox.receive('ext:mail', 'message', 'b')
    expect(seen).toHaveLength(3)
  })

  it('去重索引增量更新:追加 1000 条带键的 received 后还是同一只 Map、大小 = 未归档条数;归档到第 601 条后只剩 seq > 601 的 400 个键;与从头折一遍的结果相同', () => {
    const records: SealedInboxRecord[] = [{ seq: 1, time: 0, type: 'ledger/opened', data: { ledger: 'inbox', version: 1 } }]
    const fold = foldInbox(records)
    const index = fold.dedupe
    for (let seq = 2; seq <= 1001; seq++) {
      const record = keyedReceived(seq, `k-${seq}`)
      records.push(record)
      foldInboxRecord(fold, record)
    }
    expect(fold.dedupe).toBe(index)
    expect(fold.dedupe.size).toBe(1000)
    expect(fold.dedupe.get(dedupeSlot('ext:mail', 'k-5'))).toBe(5)
    const archived: SealedInboxRecord = { seq: 1002, time: 1002, type: 'event/archived', data: { throughSeq: 601, reason: 'all-waiters-passed' } }
    records.push(archived)
    foldInboxRecord(fold, archived)
    expect(fold.dedupe).toBe(index)
    expect(fold.archivedThrough).toBe(601)
    expect(fold.dedupe.size).toBe(400)
    expect(Math.min(...fold.dedupe.values())).toBe(602)
    expect(foldInbox(records)).toEqual(fold)
  })
})
