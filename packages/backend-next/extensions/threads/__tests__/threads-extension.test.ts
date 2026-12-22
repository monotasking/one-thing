import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { sessionContract } from '@onething/contract/session'
import { taskContract } from '@onething/contract/task'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { createManualClock } from '@onething/backend-next/clock'
import type { Session } from '@onething/backend-next/session'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension } from '../../fake-provider/fake-provider-extension.js'
import { workspaceExtension } from '../../workspace/workspace-extension.js'
import { threadsExtension } from '../threads-extension.js'

let root: string
let workdir: string
let backend: Backend
let sessions: ContractClient<typeof sessionContract>
let tasks: ContractClient<typeof taskContract>

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-threads-'))
  workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, threadsExtension, workspaceExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, clock: createManualClock(1_000_000) })
  const address = backend.address()!
  const client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
  sessions = client.of(sessionContract)
  tasks = client.of(taskContract)
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const say = async (session: Session, text: string): Promise<void> => {
  await session.send({ text })
  await session.idle()
}
const call = async (session: Session, name: string, args: unknown): Promise<void> => {
  await say(session, `!tool ${name} ${JSON.stringify(args)}\n!tool read {"path":"#0","offset":1,"limit":1}`)
}
const toolResults = async (session: Session) => (await session.records())
  .flatMap((record) => (record.type === 'toolCall/result' ? [record.data as { ok: boolean; result: { text: string } }] : []))
const userMessages = (records: readonly SealedSessionRecord[]) => records.flatMap((record) => (record.type === 'message/user' ? [record.data] : []))
const runStarts = (records: readonly SealedSessionRecord[]) => records.filter((record) => record.type === 'run/start').length
const namesBlock = (session: Session): string | undefined => session.task().memory.turn.find((block) => block.key === 'names')?.text as string | undefined
const waitFor = async (condition: () => Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 400; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}
const openThread = async (project: Session, title: string, instructions: string): Promise<Session> => {
  await say(project, `!tool thread_open ${JSON.stringify({ title, instructions })}`)
  const children = await backend.sessions.children(project.id)
  const thread = await backend.sessions.open(children.at(-1)!.id)
  await thread.idle()
  return thread
}

describe('threads 扩展与项目里的名字', () => {
  it('thread_open 开出 #T1 并把指令当第一句发过去;项目环境块里有 #T1(能读能写),线程环境块里有 #项目(只能写)', async () => {
    const project = await backend.sessions.create({ kind: 'project', workdir, title: '项目' })
    const thread = await openThread(project, '修登录', '先看看')
    expect(thread.fold().meta).toMatchObject({ kind: 'coding', parentSessionId: project.id, ordinal: 1, title: '修登录' })
    expect((await toolResults(project))[0]).toMatchObject({ ok: true, result: { text: expect.stringContaining('线程 #T1 已开') } })
    expect(userMessages(await thread.records()).map((m) => m.content)).toEqual(['先看看'])
    expect(namesBlock(project)).toBe('#T1 thread "修登录" (read, write)')
    expect(namesBlock(thread)).toBe('#项目 project "项目" (write)')
    expect(thread.task().settings.tools).toContain('exit')
    expect(project.task().settings.tools).not.toContain('exit')
  })

  it('线程 write #项目:项目收到一条带来路头的用户消息(来源 session:<线程>),并马上开一轮', async () => {
    const project = await backend.sessions.create({ kind: 'project', workdir, title: '项目' })
    const thread = await openThread(project, '修登录', '先看看')
    const before = runStarts(await project.records())
    await call(thread, 'write', { path: '#项目', content: '登录修好了' })
    expect((await toolResults(thread)).at(-2)).toMatchObject({ ok: true, result: { text: '已写给 #项目,它开始新的一轮' } })
    await waitFor(async () => runStarts(await project.records()) > before)
    await project.idle()
    expect(userMessages(await project.records()).at(-1)).toMatchObject({ content: '[#T1 写给你]\n登录修好了', source: `session:${thread.id}` })
  })

  it('线程 exit:进程表里它那一行成 ended(ok → completed、summary 原样),项目环境块写明已退出;项目再 write #T1,线程开一轮、退出作废', async () => {
    const project = await backend.sessions.create({ kind: 'project', workdir, title: '项目' })
    const thread = await openThread(project, '修登录', '先看看')
    await call(thread, 'exit', { ok: true, summary: '修好了\n改了 auth.ts' })
    const rowOf = async () => (await tasks.queries.list({ parentId: project.id })).items.find((row) => row.id === thread.id)
    expect(await rowOf()).toMatchObject({ state: 'ended', end: { outcome: 'completed', code: 0, summary: '修好了\n改了 auth.ts' } })
    expect(namesBlock(project)).toBe('#T1 thread "修登录" (read, write) exited ok: 修好了')
    await call(project, 'write', { path: '#T1', content: '再补一个测试' })
    await waitFor(async () => userMessages(await thread.records()).length === 3)
    await thread.idle()
    expect(userMessages(await thread.records()).at(-1)).toMatchObject({ content: '[#项目 写给你]\n再补一个测试', source: `session:${project.id}` })
    expect(thread.fold().meta.exit).toBeUndefined()
    expect((await rowOf())?.state).toBe('sleeping')
  })

  it('用户经 session.exit / reopen 标线程办不下去与重开;不是线程的答 NOT_A_THREAD;没有父会话的会话调 exit 工具也被拒', async () => {
    const project = await backend.sessions.create({ kind: 'project', workdir, title: '项目' })
    const thread = await openThread(project, '修登录', '先看看')
    expect(await sessions.commands.exit({ sessionId: thread.id, ok: false, summary: '缺凭证' })).toEqual({ exited: true })
    expect(thread.fold().meta.exit).toMatchObject({ ok: false, summary: '缺凭证', by: 'user' })
    expect((await tasks.queries.list({ parentId: project.id })).items.find((row) => row.id === thread.id)).toMatchObject({ state: 'ended', end: { outcome: 'failed', code: 1 } })
    expect(await sessions.commands.reopen({ sessionId: thread.id })).toEqual({ reopened: true })
    expect(await sessions.commands.reopen({ sessionId: thread.id })).toEqual({ reopened: false })
    await expect(sessions.commands.exit({ sessionId: project.id, ok: true })).rejects.toMatchObject({ code: 'NOT_A_THREAD' })
    const lone = await backend.sessions.create({ workdir })
    await say(lone, '!tool exit {"ok":true,"summary":"x"}')
    expect((await toolResults(lone))[0]).toMatchObject({ ok: false })
  })

  it('线程退出后后端重启:还没打开过它,进程表里照样是 ended(收场写在账本里,不随进程丢)', async () => {
    const project = await backend.sessions.create({ kind: 'project', workdir, title: '项目' })
    const thread = await openThread(project, '修登录', '先看看')
    await sessions.commands.exit({ sessionId: thread.id, ok: false, summary: '缺凭证' })
    await backend.dispose()
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, threadsExtension, workspaceExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, clock: createManualClock(2_000_000) })
    const address = backend.address()!
    const again = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(taskContract)
    expect((await again.queries.list({ parentId: project.id })).items.find((row) => row.id === thread.id)).toMatchObject({ state: 'ended', end: { outcome: 'failed', code: 1, summary: '缺凭证' } })
  })

  it('项目可以不带工作目录:它的线程也没有;项目里 write 只能写 #名字,写文件被拒', async () => {
    const project = await backend.sessions.create({ kind: 'project', title: '无目录' })
    const thread = await openThread(project, '查资料', '查一下')
    expect(thread.task().settings.workdir).toBeNull()
    await call(project, 'write', { path: path.join(root, 'x.txt'), content: 'x' })
    expect((await toolResults(project)).at(-2)).toMatchObject({ ok: false, result: { text: expect.stringContaining('这个会话只读') } })
    await expect(fs.access(path.join(root, 'x.txt'))).rejects.toThrow()
  })

  it('编程会话也能开线程:同一个目录,两边的环境块互相认得,线程 write #项目 叫醒它,它 write #T1 叫醒线程', async () => {
    const coding = await backend.sessions.create({ workdir, title: '修播放器' })
    const thread = await openThread(coding, '查资料', '查一下')
    expect(thread.fold().meta).toMatchObject({ kind: 'coding', parentSessionId: coding.id, ordinal: 1 })
    expect(thread.task().settings).toMatchObject({ workdir })
    expect(thread.task().settings.tools).toContain('exit')
    expect(coding.task().settings.tools).not.toContain('exit')
    expect(namesBlock(coding)).toBe('#T1 thread "查资料" (read, write)')
    expect(namesBlock(thread)).toBe('#项目 coding "修播放器" (write)')
    const before = runStarts(await coding.records())
    await call(thread, 'write', { path: '#项目', content: '查到了' })
    await waitFor(async () => runStarts(await coding.records()) > before)
    await coding.idle()
    expect(userMessages(await coding.records()).at(-1)).toMatchObject({ content: '[#T1 写给你]\n查到了', source: `session:${thread.id}` })
    await call(coding, 'write', { path: '#T1', content: '再查一处' })
    await waitFor(async () => userMessages(await thread.records()).some((message) => message.content === '[#项目 写给你]\n再查一处'))
    await thread.idle()
  })

  it('线程和聊天会话开不了线程,答原因,不留下空会话', async () => {
    const coding = await backend.sessions.create({ workdir })
    const thread = await openThread(coding, '查资料', '查一下')
    const chat = await backend.sessions.create({})
    for (const [session, reason] of [[thread, '线程不能再开线程'], [chat, '线程只能开在项目或编程会话下']] as const) {
      await say(session, '!tool thread_open {"title":"x","instructions":"y"}')
      expect((await toolResults(session)).at(-1)).toMatchObject({ ok: false, result: { text: expect.stringContaining(reason) } })
      expect(await backend.sessions.children(session.id)).toEqual([])
    }
  })
})
