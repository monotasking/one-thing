import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { RUN_RESUME_SOURCE, runResumeContract } from '@onething/contract/run-resume'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { runResumeExtension } from '../run-resume-extension.js'

const HOUR = 3_600_000

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const resumeOf = (w: World): ContractClient<typeof runResumeContract> => new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(runResumeContract)

async function say(w: World, sessionId: string, text: string): Promise<void> {
  const session = await w.sessions.open(sessionId)
  await session.send({ text })
  await session.idle()
}

async function stopped(): Promise<{ w: World; sessionId: string }> {
  world = await buildWorld({ extensions: [runResumeExtension], http: true })
  world.fake.respond((request) => (JSON.stringify(request.messages.at(-1)).includes('会断的活') ? { fail: { name: 'ProviderHttpError', message: '额度用完了' } } : undefined))
  const { id } = await world.sessions.create({ workdir: world.workdir })
  await say(world, id, '会断的活')
  return { w: world, sessionId: id }
}

async function runsOf(w: World, sessionId: string): Promise<string[]> {
  return (await w.sessions.fold(sessionId)).messages.filter((message): message is FoldedAssistantMessage => message.role === 'assistant').map((run) => run.status)
}

async function until(done: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await done()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到')
}

const quiet = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60))

describe('接着做', () => {
  it('现在就接着做:发一句来源是扩展的话,再跑一轮;最后一轮好好的会话不发', async () => {
    const { w, sessionId } = await stopped()
    expect(await resumeOf(w).commands.now({ sessionIds: [sessionId] })).toEqual({ resumed: [sessionId] })
    await until(async () => (await runsOf(w, sessionId)).at(-1) === 'completed')
    expect((await w.sessions.fold(sessionId)).messages.filter((message) => message.role === 'user').map((message) => message.source)).toEqual(['user', RUN_RESUME_SOURCE])
    expect(await resumeOf(w).commands.now({ sessionIds: [sessionId] })).toEqual({ resumed: [] })
  })

  it('和线程一起继续:只有开线程的那个会话被告知线程也在接着做', async () => {
    const { w, sessionId } = await stopped()
    const thread = await w.sessions.create({ parentSessionId: sessionId, workdir: w.workdir })
    await say(w, thread.id, '会断的活')
    await resumeOf(w).commands.now({ sessionIds: [sessionId, thread.id] })
    const said = async (id: string): Promise<string> => String((await w.sessions.fold(id)).messages.filter((message) => message.role === 'user').at(-1)?.content)
    expect(await said(sessionId)).toContain('线程也会各自接着做')
    expect(await said(thread.id)).toMatch(/^继续。/)
    expect(await said(thread.id)).not.toContain('线程')
  })

  it('约在恢复的时候:没到不发,到了发一次', async () => {
    const { w, sessionId } = await stopped()
    const at = w.clock.now() + HOUR
    expect((await resumeOf(w).commands.book({ sessionIds: [sessionId], at })).bookings).toMatchObject([{ sessionId, at }])
    w.clock.advance(HOUR - 1000)
    await quiet()
    expect(await runsOf(w, sessionId)).toEqual(['failed'])
    w.clock.advance(60_000)
    await until(async () => (await runsOf(w, sessionId)).length === 2)
    await (await w.sessions.open(sessionId)).idle()
    expect((await resumeOf(w).queries.list({})).bookings).toEqual([])
    w.clock.advance(HOUR)
    await quiet()
    expect(await runsOf(w, sessionId)).toEqual(['failed', 'completed'])
  })

  it('等着的时候又说了别的话:这一约作废', async () => {
    const { w, sessionId } = await stopped()
    await resumeOf(w).commands.book({ sessionIds: [sessionId], at: w.clock.now() + HOUR })
    await say(w, sessionId, '先做别的')
    expect((await resumeOf(w).queries.list({})).bookings).toEqual([])
  })

  it('等着的时候换了模型:作废;自己也能取消', async () => {
    const { w, sessionId } = await stopped()
    const book = () => resumeOf(w).commands.book({ sessionIds: [sessionId], at: w.clock.now() + HOUR })
    await book()
    expect(await resumeOf(w).commands.cancel({ sessionIds: [sessionId] })).toEqual({ cancelled: [sessionId] })
    await book()
    await (await w.sessions.open(sessionId)).configure({ set: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    await until(async () => (await resumeOf(w).queries.list({})).bookings.length === 0)
  })

  it('约好以后关了应用:错过的一打开就补上', async () => {
    const { w, sessionId } = await stopped()
    await resumeOf(w).commands.book({ sessionIds: [sessionId], at: w.clock.now() + HOUR })
    const again = await w.reopen({ offlineMs: 2 * HOUR })
    world = again
    again.clock.advance(1)
    await until(async () => (await runsOf(again, sessionId)).length === 2)
  })
})
