import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { ExtensionStorageSpace } from '@onething/backend-next/storage'
import { WECHAT_SEGMENT_CHARS, WechatOutbox, clientIdOf, outboxFileOf, resendDelayMs, splitText, type OutboxQueueFile } from '../wechat-outbox.js'
import type { WechatState } from '../wechat-state.js'
import { FAKE_BOT_TOKEN, startFakeIlink, type FakeIlink } from './wechat-fake-ilink.js'

describe('回复分段 splitText', () => {
  it('不超过 2000 字原样一段;正好 2000 字也是一段;空白段不发', () => {
    expect(splitText('你好')).toEqual(['你好'])
    expect(splitText('字'.repeat(WECHAT_SEGMENT_CHARS))).toEqual(['字'.repeat(WECHAT_SEGMENT_CHARS)])
    expect(splitText('   \n')).toEqual([])
    expect(splitText('')).toEqual([])
  })

  it('超长时优先在后半段的最后一个换行处切,没有换行就在句末标点处切,都没有就硬切;每段不超过上限、拼起来是原文', () => {
    const byLine = `${'甲'.repeat(1500)}\n${'乙'.repeat(1000)}`
    expect(splitText(byLine)).toEqual([`${'甲'.repeat(1500)}\n`, '乙'.repeat(1000)])
    const bySentence = `${'丙'.repeat(1200)}。${'丁'.repeat(1200)}`
    expect(splitText(bySentence)).toEqual([`${'丙'.repeat(1200)}。`, '丁'.repeat(1200)])
    const early = `${'戊'.repeat(10)}\n${'己'.repeat(2500)}`
    const hard = splitText(early)
    expect(hard.map((segment) => Array.from(segment).length)).toEqual([2000, 511])
    for (const text of [byLine, bySentence, early]) expect(splitText(text).join('')).toBe(text)
  })

  it('按字符(码点)数,不把表情这类代理对劈成两半', () => {
    const emoji = '😀'.repeat(2001)
    const segments = splitText(emoji)
    expect(segments.map((segment) => Array.from(segment).length)).toEqual([2000, 1])
    expect(segments.every((segment) => !/[\uD800-\uDBFF]$/.test(segment))).toBe(true)
  })
})

interface Bench {
  readonly fake: FakeIlink
  readonly clock: ManualClock
  readonly storage: ExtensionStorageSpace
  readonly failures: string[]
  readonly stales: number[]
  open(): Promise<WechatOutbox>
}

const benches: Array<{ readonly fake: FakeIlink; readonly root: string; readonly outboxes: WechatOutbox[] }> = []

afterEach(async () => {
  for (const bench of benches.splice(0)) {
    for (const outbox of bench.outboxes) await outbox.close()
    await bench.fake.close()
    await fs.rm(bench.root, { recursive: true, force: true })
  }
})

async function makeBench(): Promise<Bench> {
  const fake = await startFakeIlink()
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-wechat-outbox-'))
  const outboxes: WechatOutbox[] = []
  benches.push({ fake, root, outboxes })
  const clock = createManualClock(1_000_000)
  const storage = new ExtensionStorageSpace(path.join(root, 'wechat'), ['truth'])
  const failures: string[] = []
  const stales: number[] = []
  const api = { clock, log: noopLogger, storage } as unknown as ExtensionApi
  const state = { contact: (peerId: string) => ({ contextToken: `ctx-${peerId}` }) } as unknown as WechatState
  const pausedUntil = (): number | null => {
    const until = stales.at(-1) ?? null
    return until !== null && until > clock.now() ? until : null
  }
  return {
    fake, clock, storage, failures, stales,
    open: async () => {
      const outbox = await WechatOutbox.open({
        api, state, ilink: { base: fake.base, pinned: true },
        login: () => Promise.resolve({ base: fake.base, botToken: FAKE_BOT_TOKEN }),
        failed: (reason) => { failures.push(reason) },
        pausedUntil,
        stale: () => {
          stales.push(clock.now() + 60 * 60_000)
          return clock.now() + 60 * 60_000
        },
        wanted: () => Promise.resolve(true),
      })
      outboxes.push(outbox)
      return outbox
    },
  }
}

async function until(b: Bench, condition: () => boolean | Promise<boolean>, { tick = 250, attempts = 400 } = {}): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    b.clock.advance(tick)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function idleFor(b: Bench, rounds = 8, tick = 1_000): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    b.clock.advance(tick)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function queueFile(b: Bench, peerId: string): Promise<OutboxQueueFile | null> {
  return b.storage.readJson<OutboxQueueFile>('truth', outboxFileOf(peerId))
}

const texts = (b: Bench, to?: string): string[] => b.fake.sent.filter((entry) => to === undefined || entry.to === to).map((entry) => entry.text)

describe('发送落账:要发的先记待发,发成了才清掉', () => {
  it('先把这一条记进这位联系人的待发队列文件再发;发不出去(HTTP 503)就留在待发里、按 3 秒起翻倍重发,封顶 5 分钟;发成了从待发里清掉、id 记进已发;同一个 id 再排一次(在待发里或已发里)不再发', async () => {
    const b = await makeBench()
    const outbox = await b.open()
    b.fake.holdSends(503)
    await outbox.enqueue('wx-1', { kind: 'text', id: 'run:s:r1', text: '第一条' })
    expect(await queueFile(b, 'wx-1')).toMatchObject({ peerId: 'wx-1', pending: [{ kind: 'text', id: 'run:s:r1', text: '第一条', done: 0 }], sent: [] })
    await until(b, () => b.failures.length >= 2, { tick: 500 })
    expect(b.failures.slice(0, 2)).toEqual(['消息的第 1/1 段没发出去:iLink sendmessage 答 HTTP 503;3 秒后自动重发', '消息的第 1/1 段没发出去:iLink sendmessage 答 HTTP 503;6 秒后自动重发'])
    expect([1, 2, 3, 7, 8, 20].map(resendDelayMs)).toEqual([3_000, 6_000, 12_000, 192_000, 300_000, 300_000])
    await outbox.enqueue('wx-1', { kind: 'text', id: 'run:s:r1', text: '第一条' })
    expect((await queueFile(b, 'wx-1'))?.pending).toHaveLength(1)
    b.fake.holdSends(null)
    await until(b, async () => (await queueFile(b, 'wx-1'))?.sent.length === 1, { tick: 1_000 })
    expect(texts(b)).toEqual(['第一条'])
    expect(await queueFile(b, 'wx-1')).toMatchObject({ pending: [], sent: ['run:s:r1'] })
    await outbox.enqueue('wx-1', { kind: 'text', id: 'run:s:r1', text: '第一条' })
    await outbox.enqueue('wx-1', { kind: 'text', id: 'run:s:r2', text: '第二条' })
    await until(b, () => b.fake.sent.length >= 2)
    await idleFor(b)
    expect(texts(b)).toEqual(['第一条', '第二条'])
  })

  it('重启补发:关掉时没发完的(长回复只发了第一段)留在待发里,记着发到第几段;重新打开先接着发剩下的段,发过的段不重发;每段的 client_id 按「条目 id + 第几段」定', async () => {
    const b = await makeBench()
    const first = await b.open()
    const long = `${'甲'.repeat(1990)}\n${'乙'.repeat(1990)}\n${'丙'.repeat(100)}`
    await first.enqueue('wx-1', { kind: 'text', id: 'run:s:long', text: long })
    await until(b, () => b.fake.sent.length >= 1, { tick: 0 })
    b.fake.holdSends(503)
    await until(b, () => b.failures.length >= 1)
    await first.close()
    expect(await queueFile(b, 'wx-1')).toMatchObject({ pending: [{ id: 'run:s:long', done: 1 }] })
    b.fake.holdSends(null)
    const second = await b.open()
    await until(b, () => b.fake.sent.length >= 3)
    await idleFor(b)
    expect(texts(b)).toEqual([`${'甲'.repeat(1990)}\n`, `${'乙'.repeat(1990)}\n`, '丙'.repeat(100)])
    expect(texts(b).join('')).toBe(long)
    expect(b.fake.clientIds).toEqual([0, 1, 2].map((index) => clientIdOf(`run:s:long#${index}`)))
    await until(b, async () => (await queueFile(b, 'wx-1'))?.pending.length === 0)
    expect(await queueFile(b, 'wx-1')).toMatchObject({ pending: [], sent: ['run:s:long'] })
    await second.close()
  })

  it('按联系人分队列(一人一个文件):一位联系人那边一直发不出去在退避,别的联系人的照发,不排在它后面;它恢复后自己补上', async () => {
    const b = await makeBench()
    const outbox = await b.open()
    b.fake.holdSends(503, 'wx-a')
    await outbox.enqueue('wx-a', { kind: 'text', id: 'a1', text: '给 A 的' })
    await until(b, () => b.failures.length >= 3)
    await outbox.enqueue('wx-b', { kind: 'text', id: 'b1', text: '给 B 的' })
    await until(b, () => texts(b, 'wx-b').length >= 1, { tick: 0 })
    expect(texts(b, 'wx-a')).toEqual([])
    expect(outbox.pending('wx-a')).toBe(1)
    b.fake.holdSends(null, 'wx-a')
    await until(b, () => texts(b, 'wx-a').length >= 1, { tick: 1_000 })
    expect(texts(b)).toEqual(['给 B 的', '给 A 的'])
    expect(outboxFileOf('wx-a')).not.toBe(outboxFileOf('wx-b'))
    expect(outboxFileOf('wx-a')).toMatch(/^outbox-[0-9a-f]{24}\.json$/)
  })

  it('sendmessage 答 -14:当会话超时暂停(这一条不丢),一小时后接着发;别的非 0 ret 丢掉这一条、记原因,后面的照发', async () => {
    const b = await makeBench()
    const outbox = await b.open()
    b.fake.sendRets([-14])
    await outbox.enqueue('wx-1', { kind: 'text', id: 't1', text: '超时前排的' })
    await until(b, () => b.stales.length >= 1, { tick: 0 })
    await idleFor(b, 6, 5 * 60_000)
    expect(texts(b)).toEqual([])
    expect(outbox.pending('wx-1')).toBe(1)
    b.clock.advance(31 * 60_000)
    await until(b, () => texts(b).length >= 1)
    expect(texts(b)).toEqual(['超时前排的'])
    b.fake.sendRets([-1])
    await outbox.enqueue('wx-1', { kind: 'text', id: 't2', text: '会被拒的' })
    await outbox.enqueue('wx-1', { kind: 'text', id: 't3', text: '后面的' })
    await until(b, () => texts(b).length >= 2)
    expect(texts(b)).toEqual(['超时前排的', '后面的'])
    expect(b.failures).toContain('消息的第 1/1 段没发出去:sendmessage 答 ret=-1')
    await until(b, () => outbox.pending('wx-1') === 0, { tick: 0 })
  })
})
