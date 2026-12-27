import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract } from '@onething/contract/session'
import type { FoldedAssistantMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import type { Session } from '../session-commands.js'
import { sessionRowsOf } from '../session-program.js'
import { buildWorld, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld() })
afterEach(async () => { await world.dispose() })

const usersOf = (session: Session): FoldedUserMessage[] => session.fold().messages.filter((m): m is FoldedUserMessage => m.role === 'user')
const branchOf = (session: Session, content: string): string | undefined => usersOf(session).find((m) => m.content === content)?.branchId
const lastAnswerOf = (session: Session): FoldedAssistantMessage => session.fold().messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant').at(-1)!
const codeOf = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run()
  } catch (err) {
    if (err instanceof ContractError) return err.code
    throw err
  }
  return 'ok'
}
async function chat(session: Session, ...texts: string[]): Promise<void> {
  for (const text of texts) {
    await session.send({ text })
    expect((await session.idle())?.outcome).toBe('completed')
  }
}
async function retried(id: string): Promise<{ readonly session: Session; readonly branchId: string }> {
  const session = await world.sessions.create({ id })
  await chat(session, '一', '二')
  const { branchId } = await session.retry(usersOf(session)[1].id)
  await session.idle()
  return { session, branchId }
}

describe('一个会话只有一条当前对话', () => {
  it('重试出来的立刻成为当前:不写分支的话进它,重启之后还是它', async () => {
    const { session, branchId } = await retried('current-retry')
    expect(session.fold().currentBranchId).toBe(branchId)
    await chat(session, '三')
    expect(branchOf(session, '三')).toBe(branchId)
    world = await world.reopen()
    expect((await world.sessions.open('current-retry')).fold().currentBranchId).toBe(branchId)
  })

  it('别的会话的回话、定时消息、后台命令结果都进当前对话', async () => {
    const { session, branchId } = await retried('current-arrivals')
    const other = await world.sessions.create({ id: 'other' })
    await world.sessions.relay(other.id, session.id, { text: '线程的回话', source: `session:${other.id}` })
    await session.idle()
    expect(branchOf(session, '线程的回话')).toBe(branchId)
    await session.send({ text: '到点了', source: 'ext:timer' })
    await session.idle()
    expect(branchOf(session, '到点了')).toBe(branchId)
    await session.wake([{ number: 1, label: '后台命令', ending: null }], 'main')
    await session.idle()
    expect(usersOf(session).find((m) => m.source === 'task')?.branchId).toBe(branchId)
    await session.postNotice(usersOf(session)[0].id, { kind: 'status', from: { sessionId: other.id, runId: null, by: 'core' }, text: '说一声' })
    expect(session.fold().notices.at(-1)?.branchId).toBe(branchId)
  })

  it('恢复这一版:它变回当前,换下来的那条一条消息不少,再恢复回去也行;已经是当前就不落账', async () => {
    const { session, branchId } = await retried('current-restore')
    await chat(session, '新的往后聊')
    const messages = session.fold().messages
    await session.restore('main')
    expect(session.fold().currentBranchId).toBe('main')
    expect(session.fold().messages).toEqual(messages)
    await chat(session, '回到旧的接着聊')
    expect(branchOf(session, '回到旧的接着聊')).toBe('main')
    await session.restore(branchId)
    const { lastSeq } = session.fold()
    await session.restore(branchId)
    expect(session.fold().lastSeq).toBe(lastSeq)
    expect(session.fold().currentBranchId).toBe(branchId)
    expect(await codeOf(() => session.restore('ghost'))).toBe('BRANCH_NOT_FOUND')
  })

  it('旧版本不能直接接着聊:用户往那上面发答 BRANCH_NOT_CURRENT,不落账', async () => {
    const { session } = await retried('current-readonly')
    const { lastSeq } = session.fold()
    expect(await codeOf(() => session.send({ text: '往旧版本说', branchId: 'main' }))).toBe('BRANCH_NOT_CURRENT')
    expect(session.fold().lastSeq).toBe(lastSeq)
  })

  it('当前对话正在跑时不能换下它:恢复与重试都答 SESSION_RUNNING', async () => {
    const { session, branchId } = await retried('current-busy')
    const { runId } = await session.send({ text: '!hang' })
    expect(session.inFlight()?.runId).toBe(runId)
    expect(await codeOf(() => session.restore('main'))).toBe('SESSION_RUNNING')
    expect(await codeOf(() => session.retry(usersOf(session)[0].id))).toBe('SESSION_RUNNING')
    expect(session.fold().currentBranchId).toBe(branchId)
    session.abort('user')
    await session.idle()
  })

  it('任务自己开的旁支不动当前对话,那上面的后台结果也留在那上面;恢复它才成为当前', async () => {
    const session = await world.sessions.create({ id: 'current-aside' })
    await chat(session, '一')
    const { branchId } = await session.branch({ fromMessageId: usersOf(session)[0].id, title: 'fake/a' })
    expect(session.fold().currentBranchId).toBe('main')
    await session.send({ text: '旁支上的题', source: 'job:1', branchId })
    await session.idle()
    expect(session.fold().currentBranchId).toBe('main')
    await session.wake([{ number: 1, label: '后台命令', ending: null }], branchId)
    await session.idle()
    expect(usersOf(session).find((m) => m.source === 'task')?.branchId).toBe(branchId)
    await session.restore(branchId)
    await chat(session, '用这个')
    expect(branchOf(session, '用这个')).toBe(branchId)
  })

  it('状态与进程表里会话自己那一行按当前对话算:出错之后重试成功,不再停在出错', async () => {
    const session = await world.sessions.create({ id: 'current-row' })
    world.fake.respond((request) => (JSON.stringify(request.messages.at(-1)).includes('会坏的') ? { fail: { name: 'ProviderError', message: '坏了' } } : undefined))
    await session.send({ text: '会坏的' })
    await session.idle()
    expect(sessionRowsOf(session.fold())[0].end?.outcome).toBe('failed')
    const { branchId } = await session.branch({ fromMessageId: null, current: true })
    await chat(session, '换个问法')
    expect(sessionRowsOf(session.fold())).toEqual([expect.objectContaining({ id: session.id, branchId, end: expect.objectContaining({ outcome: 'completed' }) })])
    expect(session.status().lastRunOutcome).toBe('completed')
    await session.restore('main')
    expect(session.status().lastRunOutcome).toBe('failed')
    expect(sessionRowsOf(session.fold())[0].end?.outcome).toBe('failed')
  })
})

describe('经 HTTP', () => {
  it('session.branch 开出来的就是当前;page 不写分支给当前对话,折账里带着是哪一条;session.restore 换回去', async () => {
    await world.dispose()
    world = await buildWorld({ http: true })
    const session = await world.sessions.create({ id: 'current-http' })
    await chat(session, '一', '二')
    const client = new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)
    const { branchId } = await client.commands.branch({ sessionId: session.id, fromMessageId: lastAnswerOf(session).id })
    await client.commands.send({ sessionId: session.id, text: '改过的' })
    await session.idle()
    const page = await client.queries.page({ sessionId: session.id, limit: 20 })
    expect(page.branchId).toBe(branchId)
    expect(page.fold.currentBranchId).toBe(branchId)
    expect(await client.commands.restore({ sessionId: session.id, branchId: 'main' })).toEqual({ branchId: 'main' })
    expect((await client.queries.page({ sessionId: session.id, limit: 20 })).branchId).toBe('main')
    await expect(client.commands.send({ sessionId: session.id, text: 'x', branchId })).rejects.toMatchObject({ code: 'BRANCH_NOT_CURRENT' })
  })
})
