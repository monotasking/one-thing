import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import type { Session } from '../session-commands.js'
import { buildWorld, ledgerReadsOf, turnWithSteering, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld({ http: true }) })
afterEach(async () => { await world.dispose() })

const session = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)
const ledgerFile = (sessionId: string): string => path.join(world.root, 'store', 'sessions', sessionId, 'ledger.jsonl')

async function chat(target: Session, ...texts: string[]): Promise<void> {
  for (const text of texts) {
    await target.send({ text })
    expect((await target.idle())?.outcome).toBe('completed')
  }
}

describe('session.page', () => {
  it('冷载最新一页:按轮从新往旧凑够 limit 条、轮不拆;答 hasMoreBefore、before、messagesBefore、blocksBefore、chain;拿 before 一页页往上翻到头,拼起来与 session.get 的消息逐条相等;开着的会话翻页不读盘,没开的只在打开时读一遍', async () => {
    const opened = await world.sessions.create({ id: 'paged' })
    await chat(opened, '一', '二', '三', '四', '五', '六')
    const whole = await session().queries.get({ sessionId: 'paged' })
    world = await world.reopen()

    const first = await ledgerReadsOf(ledgerFile('paged'), () => session().queries.page({ sessionId: 'paged', limit: 4 }))
    expect(first.reads).toBe(1)
    const newest = first.result
    expect(newest.fold.messages.map((m) => m.id)).toEqual(whole.messages.slice(-4).map((m) => m.id))
    expect([newest.branchId, newest.hasMoreBefore, newest.before, newest.messagesBefore]).toEqual([ROOT_BRANCH_ID, true, whole.messages[8].id, 8])
    expect(newest.blocksBefore).toEqual((whole.messages[7] as { environmentBlocks: unknown }).environmentBlocks)
    expect(newest.chain).toEqual([{ branchId: ROOT_BRANCH_ID, untilSeq: null }])
    expect([newest.fold.meta, newest.fold.branches, newest.fold.lastSeq]).toEqual([whole.meta, whole.branches, whole.lastSeq])

    const pages = [newest]
    const walked = await ledgerReadsOf(ledgerFile('paged'), async () => {
      while (pages.at(-1)!.hasMoreBefore) pages.push(await session().queries.page({ sessionId: 'paged', limit: 4, before: pages.at(-1)!.before! }))
    })
    expect(walked.reads).toBe(0)
    expect(pages.map((page) => page.fold.messages.length)).toEqual([4, 4, 4])
    expect(pages.at(-1)).toMatchObject({ hasMoreBefore: false, before: null, messagesBefore: 0, blocksBefore: null })
    expect(pages.reverse().flatMap((page) => page.fold.messages)).toEqual(whole.messages)
  })

  it('插话归它插进的那一轮,一页里轮不拆开:limit 2 时最新一页是最后一轮,往上一页是带插话的那一轮的三条消息', async () => {
    const opened = await world.sessions.create({ id: 'paged-steer', workdir: world.workdir })
    const turn = await turnWithSteering(world, opened)
    await chat(opened, '再来一句')
    const newest = await session().queries.page({ sessionId: 'paged-steer', limit: 2 })
    expect(newest.fold.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(newest.before).toBe(newest.fold.messages[0].id)
    const steered = await session().queries.page({ sessionId: 'paged-steer', limit: 2, before: newest.before! })
    expect(steered.fold.messages.map((m) => m.id)).toEqual([turn.openerId, turn.runId, turn.steerId])
    expect(steered.hasMoreBefore).toBe(false)
  })

  it('给 branchId 翻那条分支:父分支链到落点为止 + 分支自己的;重试开出的分支最新一页里有被重答的那条用户消息', async () => {
    const opened = await world.sessions.create({ id: 'paged-branch' })
    await chat(opened, '一', '二', '三')
    const second = opened.fold().messages[2]
    const retried = await opened.retry(second.id)
    await opened.idle(retried.branchId)
    const page = await session().queries.page({ sessionId: 'paged-branch', branchId: retried.branchId, limit: 2 })
    expect(page.fold.messages.map((m) => m.id)).toEqual([second.id, retried.runId])
    expect(page.chain).toEqual([{ branchId: retried.branchId, untilSeq: null }, { branchId: ROOT_BRANCH_ID, untilSeq: second.seq }])
    const older = await session().queries.page({ sessionId: 'paged-branch', branchId: retried.branchId, limit: 2, before: page.before! })
    expect(older.fold.messages.map((m) => m.id)).toEqual(opened.fold().messages.slice(0, 2).map((m) => m.id))
  })

  it('错误码:没有的会话 SESSION_NOT_FOUND、没有的分支 BRANCH_NOT_FOUND、before 不在这条分支的时间线上 MESSAGE_NOT_FOUND、limit 不给或不是正整数 INVALID_INPUT;limit 封顶 200', async () => {
    const opened = await world.sessions.create({ id: 'paged-errors' })
    await chat(opened, '一')
    await expect(session().queries.page({ sessionId: 'nobody', limit: 5 })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    await expect(session().queries.page({ sessionId: 'paged-errors', branchId: 'ghost', limit: 5 })).rejects.toMatchObject({ code: 'BRANCH_NOT_FOUND' })
    await expect(session().queries.page({ sessionId: 'paged-errors', before: 'ghost', limit: 5 })).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' })
    await expect(session().queries.page({ sessionId: 'paged-errors', limit: 0 })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(session().queries.page({ sessionId: 'paged-errors' } as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect((await session().queries.page({ sessionId: 'paged-errors', limit: 10_000 })).fold.messages).toHaveLength(2)
  })
})

describe('开着的会话不为读最近几条读盘', () => {
  it('session.ledger 的 after 落在内存里留的那一段、session.budget 最近一次请求的预算在那一段里:都不读盘', async () => {
    const opened = await world.sessions.create({ id: 'tail-reads' })
    await chat(opened, '一', '二')
    const lastSeq = opened.fold().lastSeq
    const { result, reads } = await ledgerReadsOf(ledgerFile('tail-reads'), async () => [
      await session().queries.ledger({ sessionId: 'tail-reads', after: lastSeq - 5 }),
      await session().queries.budget({ sessionId: 'tail-reads' }),
    ] as const)
    expect(reads).toBe(0)
    expect(result[0].records.map((record) => record.seq)).toEqual([lastSeq - 4, lastSeq - 3, lastSeq - 2, lastSeq - 1, lastSeq])
    expect(result[1]).toMatchObject({ runId: opened.fold().messages.at(-1)!.id, requestIndex: 0 })
  })
})
