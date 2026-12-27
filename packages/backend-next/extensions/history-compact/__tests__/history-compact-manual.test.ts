import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { historyCompactContract } from '@onething/contract/history-compact'
import { numberedTimeline } from '@onething/contract/session-branch'
import type { FoldedAssistantMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import { defineExtension } from '@onething/backend-next/extension'
import type { Session } from '../../../session/session.js'
import { buildWorld, turnWithSteering, type World } from '../../../session/__tests__/session-world.js'
import { historyCompactExtension } from '../history-compact-extension.js'
import { INDEX_LEDGER_NOTE } from '../history-compact-index.js'

const SCENARIO_TIMEOUT_MS = 20_000

let purposes: string[]
const purposeProbe = defineExtension({
  manifest: { id: 'purpose-probe', name: '请求用途探针', version: '0.0.0', description: '测试用:记下每次请求的 purpose。' },
  activate(api) { api.stages.observe('request.after', (request) => { purposes.push(request.purpose) }) },
})

let world: World
beforeEach(async () => {
  purposes = []
  world = await buildWorld({ extensions: [historyCompactExtension, purposeProbe], http: true })
})
afterEach(async () => { await world.dispose() })

const manual = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(historyCompactContract)
const textOf = (m: { content: readonly { kind: string; text?: string }[] } | undefined): string => m?.content.map((p) => (p.kind === 'text' ? p.text ?? '' : '')).join('') ?? ''
const lastRequestUsers = (): string[] => (world.fake.requests.at(-1)?.messages ?? []).filter((m) => m.role === 'user').map(textOf)
const summaryRequests = () => world.fake.requests.filter((r) => r.system.startsWith('你把一段对话压成摘要'))
const compactions = async (session: Session) => (await session.records()).filter((r): r is Extract<SealedSessionRecord, { type: 'session/compacted' }> => r.type === 'session/compacted').map((r) => r.data)
const assistantsOf = (session: Session): FoldedAssistantMessage[] => session.fold().messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant')
const usersOf = (session: Session): FoldedUserMessage[] => session.fold().messages.filter((m): m is FoldedUserMessage => m.role === 'user')

async function chat(session: Session, from: number, to: number, branchId?: string): Promise<void> {
  for (let n = from; n <= to; n++) {
    await session.send({ text: `第${n}轮`, ...(branchId === undefined ? {} : { branchId }) })
    expect((await session.idle(branchId))?.outcome).toBe('completed')
  }
}

const entryNumber = (line: string): number => Number(/第 (\d+) 条$/.exec(line)?.[1])
const numberIn = (session: Session, branchId: string) => (messageId: string): number | undefined => numberedTimeline(session.fold(), branchId).find(({ entry }) => entry.message.id === messageId)?.number

describe('手动压缩 historyCompact.compact', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('摘要压法:不到阈值也压,最近 4 轮原样留、之前的交模型写摘要;记 session/compacted(by ext:history-compact、reason manual);下一轮从摘要接着;自动压关着也照样能手动压', async () => {
    await world.settings.patch('history-compact', { enabled: false })
    const session = await world.sessions.create({ workdir: world.workdir })
    await chat(session, 1, 5)
    expect(summaryRequests()).toHaveLength(0)
    world.fake.script([{ parts: [{ kind: 'text', text: 'S1' }] }])

    const result = await manual().commands.compact({ sessionId: session.id })
    const turn1 = assistantsOf(session)[0]
    expect(result).toEqual({ throughMessageId: turn1.id, summary: '[此前对话的摘要]\nS1', strategy: 'summary' })
    expect(summaryRequests()).toHaveLength(1)
    const transcript = textOf(summaryRequests()[0].messages[0])
    expect(transcript).toContain('第1轮')
    expect(transcript).not.toContain('第2轮')
    expect(await compactions(session)).toEqual([{ throughMessageId: turn1.id, summary: '[此前对话的摘要]\nS1', by: 'ext:history-compact', reason: 'manual' }])

    await chat(session, 6, 6)
    expect(lastRequestUsers()).toEqual(['[此前对话的摘要]\nS1', '第2轮', '第3轮', '第4轮', '第5轮', '第6轮'])
    expect(summaryRequests()).toHaveLength(1)
  })

  it('插过话的那一轮算一轮:插话不单算一轮,四轮(其中一轮插过话)答 NOTHING_TO_COMPACT;再聊一轮就把那一轮整轮压掉 —— 转录按模型当时看到的次序带着插话与前后两段回答,压完插话不在摘要后面单出来', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const turn = await turnWithSteering(world, session)
    await chat(session, 2, 4)
    await expect(manual().commands.compact({ sessionId: session.id })).rejects.toMatchObject({ code: 'NOTHING_TO_COMPACT' })
    expect(summaryRequests()).toHaveLength(0)

    await chat(session, 5, 5)
    world.fake.script([{ parts: [{ kind: 'text', text: 'S1' }] }])
    expect(await manual().commands.compact({ sessionId: session.id })).toMatchObject({ throughMessageId: turn.runId })
    const transcript = textOf(summaryRequests()[0].messages[0])
    const at = ['开始', '先做第一步', '补充一句', '收到补充'].map((piece) => transcript.indexOf(piece))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(transcript).not.toContain('第2轮')

    await chat(session, 6, 6)
    expect(lastRequestUsers()).toEqual(['[此前对话的摘要]\nS1', '第2轮', '第3轮', '第4轮', '第5轮', '第6轮'])
  })

  it('只有 4 轮或更少(压过的从落点之后数)答 NOTHING_TO_COMPACT,不请模型;同一会话两次手动压同时到,一个一个做,后一个按压完的历史算', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await chat(session, 1, 4)
    await expect(manual().commands.compact({ sessionId: session.id })).rejects.toMatchObject({ code: 'NOTHING_TO_COMPACT' })
    expect(summaryRequests()).toHaveLength(0)

    await chat(session, 5, 6)
    world.fake.script([{ parts: [{ kind: 'text', text: 'S1' }] }, { parts: [{ kind: 'text', text: 'S2' }] }])
    const streamTurn = world.fake.streamTurn.bind(world.fake)
    let release = (): void => {}
    const slowSummary = new Promise<void>((resolve) => { release = resolve })
    world.fake.streamTurn = async (request, sink) => {
      if (request.system.startsWith('你把一段对话压成摘要')) {
        setTimeout(release, 100)
        await slowSummary
      }
      return streamTurn(request, sink)
    }
    const [first, second] = await Promise.allSettled([manual().commands.compact({ sessionId: session.id }), manual().commands.compact({ sessionId: session.id })])
    expect(first).toMatchObject({ status: 'fulfilled', value: { throughMessageId: assistantsOf(session)[1].id } })
    expect(second).toMatchObject({ status: 'rejected', reason: { code: 'NOTHING_TO_COMPACT' } })
    expect(summaryRequests()).toHaveLength(1)
    expect(await compactions(session)).toHaveLength(1)
  })

  it('有轮在跑(任何一条分支)时拒 SESSION_RUNNING,不请模型、不落账;会话或分支不在答 SESSION_NOT_FOUND / BRANCH_NOT_FOUND,删了的会话也答 SESSION_NOT_FOUND', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await chat(session, 1, 5)
    const branch = await session.branch({ fromMessageId: usersOf(session)[0].id })
    await session.send({ text: '!hang', source: 'job:1', branchId: branch.branchId })
    await expect(manual().commands.compact({ sessionId: session.id })).rejects.toMatchObject({ code: 'SESSION_RUNNING' })
    expect(summaryRequests()).toHaveLength(0)
    expect(await compactions(session)).toEqual([])
    session.abort('user')
    await session.idle()

    await expect(manual().commands.compact({ sessionId: 'nobody' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    await expect(manual().commands.compact({ sessionId: session.id, branchId: 'ghost' })).rejects.toMatchObject({ code: 'BRANCH_NOT_FOUND' })
    await world.sessions.delete(session.id)
    await expect(manual().commands.compact({ sessionId: session.id })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    expect(summaryRequests()).toHaveLength(0)
  })

  it('摘要请求失败:答 COMPACT_FAILED 带服务商原话,什么都不记;会话照旧能聊、历史没被压;再压一次就成', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await chat(session, 1, 5)
    world.fake.script([{ fail: { name: 'Error', message: '网断了' } }])
    const failed = manual().commands.compact({ sessionId: session.id })
    await expect(failed).rejects.toMatchObject({ code: 'COMPACT_FAILED' })
    await expect(failed).rejects.toThrow(/压缩失败.*网断了/)
    expect(await compactions(session)).toEqual([])
    await chat(session, 6, 6)
    expect(lastRequestUsers()).toEqual(['第1轮', '第2轮', '第3轮', '第4轮', '第5轮', '第6轮'])

    world.fake.script([{ parts: [{ kind: 'text', text: 'S1' }] }])
    expect((await manual().commands.compact({ sessionId: session.id })).summary).toBe('[此前对话的摘要]\nS1')
    expect(await compactions(session)).toHaveLength(1)
  })

  it('目录压法(project 会话):不请模型,一次滚到只剩最近 4 轮,目录一轮一行;记 reason manual、strategy index', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await chat(session, 1, 6)
    const before = purposes.length
    const result = await manual().commands.compact({ sessionId: session.id })
    expect(purposes.slice(before)).toEqual([])
    const ids = usersOf(session).map((m) => m.id)
    expect(result.strategy).toBe('index')
    expect(result.throughMessageId).toBe(assistantsOf(session)[1].id)
    const lines = result.summary.split('\n')
    expect(lines.slice(0, 2)).toEqual(['此前 2 轮已滚出上下文。', INDEX_LEDGER_NOTE])
    expect(lines.slice(2).map(entryNumber)).toEqual(ids.slice(0, 2).map(numberIn(session, ROOT_BRANCH_ID)))
    expect(await compactions(session)).toEqual([{ throughMessageId: assistantsOf(session)[1].id, summary: result.summary, by: 'ext:history-compact', reason: 'manual' }])
  })

  it('压到一半会话有了新动静(别处刚在更靠后的地方压过):答 COMPACT_STALE「会话刚有新动静,再压一次」,什么都不记', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await chat(session, 1, 6)
    const a3 = assistantsOf(session)[2]
    const streamTurn = world.fake.streamTurn.bind(world.fake)
    let interfered = false
    world.fake.streamTurn = async (request, sink) => {
      if (request.system.startsWith('你把一段对话压成摘要') && !interfered) {
        interfered = true
        await session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: a3.id, summary: '别处刚压过', by: 'ext:probe', reason: 'probe', historySeq: session.fold().lastSeq })
      }
      return streamTurn(request, sink)
    }
    world.fake.script([{ parts: [{ kind: 'text', text: 'S1' }] }])
    const stale = manual().commands.compact({ sessionId: session.id })
    await expect(stale).rejects.toMatchObject({ code: 'COMPACT_STALE' })
    await expect(stale).rejects.toThrow(/会话刚有新动静,再压一次/)
    expect((await compactions(session)).map((c) => c.summary)).toEqual(['别处刚压过'])
  })

  it('目录里「此前 N 轮的摘要」那一行只认落点在这条分支上的模型摘要:根分支自己的摘要不进分支的目录', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await chat(session, 1, 6)
    const retried = await session.retry(usersOf(session)[1].id)
    await session.idle(retried.branchId)
    await world.settings.patch('history-compact', { strategy: { project: 'summary' } })
    world.fake.script([{ parts: [{ kind: 'text', text: '根分支的摘要' }] }])
    const onRoot = await manual().commands.compact({ sessionId: session.id, branchId: ROOT_BRANCH_ID })
    expect(onRoot).toMatchObject({ strategy: 'summary', throughMessageId: assistantsOf(session).filter((m) => m.branchId === ROOT_BRANCH_ID)[1].id })
    await world.settings.patch('history-compact', { strategy: { project: 'index' } })
    await chat(session, 3, 6, retried.branchId)
    const onBranch = await manual().commands.compact({ sessionId: session.id })
    const asks = usersOf(session).filter((m) => m.branchId === ROOT_BRANCH_ID).slice(0, 2).map((m) => m.id)
    const lines = onBranch.summary.split('\n')
    expect(onBranch.strategy).toBe('index')
    expect(lines.slice(0, 2)).toEqual(['此前 2 轮已滚出上下文。', INDEX_LEDGER_NOTE])
    expect(lines.slice(2).map(entryNumber)).toEqual(asks.map(numberIn(session, retried.branchId)))
  })

  it('给 branchId 只压那条分支:落点在分支自己的消息上时,分支的下一轮从摘要接着,根分支一条不受影响', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await chat(session, 1, 3)
    const retried = await session.retry(usersOf(session)[0].id)
    await session.idle(retried.branchId)
    await chat(session, 2, 6, retried.branchId)
    world.fake.script([{ parts: [{ kind: 'text', text: 'SB' }] }])
    const result = await manual().commands.compact({ sessionId: session.id, branchId: retried.branchId })
    const branchAnswers = assistantsOf(session).filter((m) => m.branchId === retried.branchId)
    expect(result.throughMessageId).toBe(branchAnswers[1].id)
    await chat(session, 7, 7, retried.branchId)
    expect(lastRequestUsers()).toEqual(['[此前对话的摘要]\nSB', '第3轮', '第4轮', '第5轮', '第6轮', '第7轮'])
    await session.restore(ROOT_BRANCH_ID)
    await session.send({ text: '根分支' })
    await session.idle(ROOT_BRANCH_ID)
    expect(lastRequestUsers()).toEqual(['第1轮', '第2轮', '第3轮', '根分支'])
  })
})

describe('落点只落在真有的消息上', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  const say = (n: number): string => `第${n}轮 ${'x'.repeat(600)}`

  it('别的会话推来的通知夹在两轮之间:自动压照常成,落点是那一轮的助手消息(不是通知);手动压也一样', async () => {
    await world.settings.patch('history-compact', { threshold: 0.55 })
    world.fake.script([...[1, 2, 3, 4, 5].map((n) => ({ parts: [{ kind: 'text' as const, text: `ok${n}` }] })), { parts: [{ kind: 'text', text: 'S1' }] }, { parts: [{ kind: 'text', text: 'ok6' }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    for (let n = 1; n <= 5; n++) {
      await session.send({ text: say(n) })
      await session.idle()
      await world.sessions.postNotice({ sessionId: session.id }, { kind: 'status', from: { sessionId: 'elsewhere', runId: null, by: 'core' }, text: `通知${n}` })
    }
    await session.send({ text: say(6) })
    expect((await session.idle())?.outcome).toBe('completed')
    expect((await compactions(session)).map((c) => c.throughMessageId)).toEqual([assistantsOf(session)[1].id])
    expect(textOf(summaryRequests()[0].messages[0])).toContain('通知1')

    const quiet = await world.sessions.create({ workdir: world.workdir })
    await world.settings.patch('history-compact', { threshold: 0.9 })
    for (let n = 1; n <= 5; n++) {
      await quiet.send({ text: `第${n}轮` })
      await quiet.idle()
      await world.sessions.postNotice({ sessionId: quiet.id }, { kind: 'status', from: { sessionId: 'elsewhere', runId: null, by: 'core' }, text: `通知${n}` })
    }
    world.fake.script([{ parts: [{ kind: 'text', text: 'S2' }] }])
    expect((await manual().commands.compact({ sessionId: quiet.id })).throughMessageId).toBe(assistantsOf(quiet)[0].id)
  })
})
