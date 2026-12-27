import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import type { FoldedUserMessage } from '@onething/contract/session-fold'
import { TIMER_PROPOSAL_DISMISSED_RECORD, timerContract, type TimerCard } from '@onething/contract/timer'
import { createManualClock } from '@onething/backend-next/clock'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { automationFolderName, automationTitle } from '../timer-automations.js'
import { createTimerExtension } from '../timer-extension.js'

const MINUTE = 60_000
const at = (iso: string): number => Date.parse(iso)
const START = at('2026-12-24T03:20:00Z')
const DAILY = { text: '总结昨天的提交,按改了什么行为写', cron: '0 9 * * *', timezone: 'UTC' }
const DUE = at('2026-12-24T09:00:00Z')
const UNTIL_DUE = DUE - START

let world: World | null = null
let home: string
beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'next-timer-home-')))
})
afterEach(async () => {
  await world?.dispose()
  world = null
  await fs.rm(home, { recursive: true, force: true })
})

async function open(): Promise<World> {
  world = await buildWorld({ extensions: [createTimerExtension(() => home)], clock: createManualClock(START), http: true })
  return world
}

function timerOf(w: World): ContractClient<typeof timerContract> {
  return new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(timerContract)
}

async function cardsOf(w: World): Promise<readonly TimerCard[]> {
  return (await timerOf(w).queries.list({})).timers
}

async function sentTo(w: World, sessionId: string): Promise<FoldedUserMessage[]> {
  return (await w.sessions.fold(sessionId)).messages.filter((message): message is FoldedUserMessage => message.role === 'user')
}

async function waitSent(w: World, sessionId: string, count: number): Promise<FoldedUserMessage[]> {
  for (let i = 0; i < 400; i++) {
    const sent = await sentTo(w, sessionId)
    if (sent.length >= count) return sent
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等不到第 ${count} 条消息`)
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

describe('自动化:到点往自己的会话里发一句话', () => {
  it('不给会话就新建一个:有目录是 coding、标题取开头那一句;到点发出去跑一轮,来源是 ext:timer;每天一次', async () => {
    const w = await open()
    const card = await timerOf(w).commands.create({ ...DAILY, workdir: w.workdir })
    expect(card).toMatchObject({ id: card.message!.sessionId, nextAt: DUE, paused: false, missedAt: null, problems: [], message: { text: DAILY.text } })
    const { meta } = await w.sessions.fold(card.id)
    expect([meta.kind, meta.title, meta.settings.workdir?.value]).toEqual(['coding', '总结昨天的提交', w.workdir])
    expect(await sentTo(w, card.id)).toEqual([])
    w.clock.advance(UNTIL_DUE)
    const [first] = await waitSent(w, card.id, 1)
    expect([first.content, first.source]).toEqual([DAILY.text, 'ext:timer'])
    await (await w.sessions.open(card.id)).idle()
    expect((await w.sessions.fold(card.id)).messages.some((message) => message.role === 'assistant')).toBe(true)
    w.clock.advance(24 * 60 * MINUTE)
    expect(await waitSent(w, card.id, 2)).toHaveLength(2)
  })

  it('没给目录:在家目录的 onething 下建一个以标题命名的空文件夹,重名加序号;工具与编程会话相同;取消之后文件夹留着', async () => {
    const w = await open()
    const [first, second] = [await timerOf(w).commands.create(DAILY), await timerOf(w).commands.create({ ...DAILY, title: '../总结昨天的提交' })]
    const own = path.join(home, 'onething')
    const { meta } = await w.sessions.fold(first.id)
    expect([meta.kind, meta.settings.workdir?.value]).toEqual(['coding', path.join(own, '总结昨天的提交')])
    expect((await w.sessions.fold(second.id)).meta.settings.workdir?.value).toBe(path.join(own, '总结昨天的提交 2'))
    expect((await w.sessions.open(first.id)).task().settings.workdir).toBe(path.join(own, '总结昨天的提交'))
    await timerOf(w).commands.remove({ sessionId: first.id })
    expect((await fs.readdir(own)).sort()).toEqual(['总结昨天的提交', '总结昨天的提交 2'])
  })

  it('文件夹名:去掉路径与系统不许的字、首尾的点;什么都不剩就叫自动化', () => {
    expect(['a/b:c', '..隐藏', '看新闻…', '???'].map(automationFolderName)).toEqual(['a b c', '隐藏', '看新闻', '自动化'])
  })

  it('给了已有会话就用那个会话、不改它的标题,再建一次是整条换掉', async () => {
    const w = await open()
    const fresh = await timerOf(w).commands.create(DAILY)
    const session = await w.sessions.create({ title: '昨天的提交' })
    await timerOf(w).commands.create({ ...DAILY, sessionId: session.id })
    await timerOf(w).commands.create({ ...DAILY, sessionId: session.id, cron: '30 9 * * *' })
    expect((await cardsOf(w)).map((card) => [card.id, card.cron])).toEqual([[fresh.id, '0 9 * * *'], [session.id, '30 9 * * *']])
    expect((await w.sessions.fold(session.id)).meta.title).toBe('昨天的提交')
  })

  it('空话、错的时间、不存在的会话、线程都拒,而且一个会话都不多建', async () => {
    const w = await open()
    const { commands } = timerOf(w)
    const before = w.sessions.list({}).length
    await expect(commands.create({ ...DAILY, text: '  ' })).rejects.toMatchObject({ code: 'TEXT_EMPTY' })
    await expect(commands.create({ ...DAILY, cron: '0 9 * *' })).rejects.toMatchObject({ code: 'CRON_INVALID' })
    await expect(commands.create({ ...DAILY, cron: '0 0 30 2 *' })).rejects.toMatchObject({ code: 'CRON_INVALID' })
    await expect(commands.create({ ...DAILY, sessionId: 'nope' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    await expect(commands.runNow({ sessionId: 'nope' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    expect(w.sessions.list({})).toHaveLength(before)
    const parent = await w.sessions.create({ workdir: w.workdir })
    await expect(commands.runNow({ sessionId: parent.id })).rejects.toMatchObject({ code: 'AUTOMATION_NOT_FOUND' })
    const thread = await w.sessions.create({ parentSessionId: parent.id })
    await expect(commands.create({ ...DAILY, sessionId: thread.id })).rejects.toMatchObject({ code: 'THREAD_NOT_ALLOWED' })
    expect(await cardsOf(w)).toEqual([])
  })

  it('暂停着到点不发,也不算错过;现在跑一次照发,不挪下一次;接着跑从此刻起算', async () => {
    let w = await open()
    const { id } = await timerOf(w).commands.create(DAILY)
    expect(await timerOf(w).commands.update({ sessionId: id, paused: true })).toMatchObject({ paused: true, nextAt: null, problems: [] })
    w.clock.advance(UNTIL_DUE + MINUTE)
    await settle()
    expect(await sentTo(w, id)).toEqual([])
    await timerOf(w).commands.runNow({ sessionId: id })
    expect(await waitSent(w, id, 1)).toHaveLength(1)
    w = world = await w.reopen({ offlineMs: 48 * 60 * MINUTE })
    expect((await cardsOf(w))[0]).toMatchObject({ paused: true, missedAt: null })
    expect(await timerOf(w).commands.update({ sessionId: id, paused: false })).toMatchObject({ paused: false, missedAt: null, nextAt: at('2026-12-27T09:00:00Z') })
  })

  it('改话和时间:下一次按新的来', async () => {
    const w = await open()
    const { id } = await timerOf(w).commands.create(DAILY)
    const card = await timerOf(w).commands.update({ sessionId: id, text: '看看有没有该升的依赖', cron: '0 4 * * *' })
    expect(card).toMatchObject({ nextAt: at('2026-12-24T04:00:00Z'), timezone: 'UTC', message: { text: '看看有没有该升的依赖' } })
    await expect(timerOf(w).commands.update({ sessionId: id, cron: 'x' })).rejects.toMatchObject({ code: 'CRON_INVALID' })
    w.clock.advance(40 * MINUTE)
    expect((await waitSent(w, id, 1))[0].content).toBe('看看有没有该升的依赖')
  })

  it('一次都没跑过就关着错过了:重开说得出错过哪一次、不补发;现在跑一次之后不再说错过,再重开也不说', async () => {
    let w = await open()
    const { id } = await timerOf(w).commands.create(DAILY)
    w = world = await w.reopen({ offlineMs: UNTIL_DUE + MINUTE })
    expect((await cardsOf(w))[0]).toMatchObject({ missedAt: DUE, nextAt: DUE + 24 * 60 * MINUTE })
    expect(await sentTo(w, id)).toEqual([])
    w.clock.advance(MINUTE)
    await timerOf(w).commands.runNow({ sessionId: id })
    await waitSent(w, id, 1)
    expect((await cardsOf(w))[0].missedAt).toBeNull()
    await (await w.sessions.open(id)).idle()
    w = world = await w.reopen()
    expect((await cardsOf(w))[0].missedAt).toBeNull()
    expect(await sentTo(w, id)).toHaveLength(1)
  })

  it('取消之后会话还在;删会话它跟着没;归档会话它自己暂停', async () => {
    const w = await open()
    const { commands } = timerOf(w)
    const [kept, deleted, archived] = [await commands.create(DAILY), await commands.create(DAILY), await commands.create(DAILY)]
    expect(await commands.remove({ sessionId: kept.id })).toEqual({ removed: true })
    expect(await commands.remove({ sessionId: kept.id })).toEqual({ removed: false })
    expect((await w.sessions.fold(kept.id)).meta.deleted).toBe(false)
    await w.sessions.delete(deleted.id)
    await (await w.sessions.open(archived.id)).archive(true)
    await settle()
    expect((await cardsOf(w)).map((card) => [card.id, card.paused])).toEqual([[archived.id, true]])
  })

  it('从 AI 的卡片上建:卡片带着是哪次调用摆的;点了不用了记进那个会话的账本', async () => {
    const w = await open()
    const talk = await w.sessions.create({})
    const proposal = { sessionId: talk.id, callId: 'call-1' }
    expect((await timerOf(w).commands.create({ ...DAILY, proposal })).proposal).toEqual(proposal)
    await timerOf(w).commands.dismissProposal({ sessionId: talk.id, callId: 'call-2' })
    const node = (await w.sessions.fold(talk.id)).ext.timer as { type: string; data: unknown }[]
    expect(node.map((record) => [record.type, record.data])).toEqual([[TIMER_PROPOSAL_DISMISSED_RECORD, { callId: 'call-2' }]])
  })

  it('AI 摆卡片不建任何东西,只回一句还没建好;时间写错当场报错', async () => {
    const w = await open()
    const session = await w.sessions.create({ settings: { tools: ['automation_propose'] } })
    w.fake.script([
      { parts: [], toolCalls: [{ id: 'good', name: 'automation_propose', args: { text: '总结昨天的提交', cron: '0 9 * * 1-5' } }, { id: 'bad', name: 'automation_propose', args: { text: '总结', cron: '每天' } }] },
      { parts: [{ kind: 'text', text: '这样可以吗?' }] },
    ])
    await session.send({ text: '以后每个工作日早上 9 点总结昨天的提交' })
    await session.idle()
    expect(await cardsOf(w)).toEqual([])
    const text = JSON.stringify((await w.sessions.fold(session.id)).messages)
    expect(text).toContain('现在还没有建好')
    expect(text).toContain('cron 解析不了')
  })
})

describe('自动化的名字', () => {
  it('取开头那一句,太长截到 24 个字', () => {
    expect(automationTitle('总结昨天的提交,按行为写')).toBe('总结昨天的提交')
    expect(automationTitle('看'.repeat(40))).toHaveLength(24)
  })
})
