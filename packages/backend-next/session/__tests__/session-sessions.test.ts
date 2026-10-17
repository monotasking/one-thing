import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import type { SessionCard } from '@onething/contract/session'
import type { Page } from '@onething/contract/shapes'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { SessionLedger } from '../session-ledger.js'
import { sessionRoutes } from '../session-routes.js'
import { buildWorld, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld() })
afterEach(async () => { await world.dispose() })

async function rejection(run: () => Promise<unknown>): Promise<ContractError> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ContractError) return err
    throw err
  }
  throw new Error('没有抛')
}

async function listCards(input: { parent?: string } = {}): Promise<Page<SessionCard>> {
  const response = await sessionRoutes(world.sessions).request('/api/session/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  return (await response.json()) as Page<SessionCard>
}

describe('建会话的种类', () => {
  it('不给 kind 按有没有 workdir 定:有 = coding,没有 = chat;给了就照给的', async () => {
    const coding = await world.sessions.create({ workdir: world.workdir })
    const chat = await world.sessions.create({})
    const explicit = await world.sessions.create({ kind: 'coding', workdir: world.workdir })
    expect(coding.fold().meta).toMatchObject({ kind: 'coding', workdir: world.workdir })
    expect(chat.fold().meta).toMatchObject({ kind: 'chat', workdir: null })
    expect(explicit.fold().meta.kind).toBe('coding')
    expect(world.sessions.list().map((row) => row.meta.kind).sort()).toEqual(['chat', 'coding', 'coding'])
  })

  it('coding 不带 workdir 拒、chat 带 workdir 拒,都是契约错误码;被拒的会话不留目录也不进索引', async () => {
    const noWorkdir = await rejection(() => world.sessions.create({ id: 'rejected-coding', kind: 'coding' }))
    expect(noWorkdir.code).toBe('CODING_WITHOUT_WORKDIR')
    const withWorkdir = await rejection(() => world.sessions.create({ id: 'rejected-chat', kind: 'chat', workdir: world.workdir }))
    expect(withWorkdir.code).toBe('CHAT_WITH_WORKDIR')
    for (const id of ['rejected-coding', 'rejected-chat']) {
      expect(world.sessions.exists(id)).toBe(false)
      await expect(fs.stat(world.storage.pathOf('sessions', id))).rejects.toThrow()
    }
  })

  it('已有的 id 再建拒 SESSION_EXISTS(含已删除的、含重启之后的);账本不多出第二条 session/created', async () => {
    const project = await world.sessions.create({ id: 'taken', kind: 'project', workdir: world.workdir })
    const gone = await world.sessions.create({ id: 'gone' })
    await gone.appendMeta({ type: 'session/deleted', data: {} })
    expect((await rejection(() => world.sessions.create({ id: 'taken' }))).code).toBe('SESSION_EXISTS')
    expect((await rejection(() => world.sessions.create({ id: 'gone', workdir: world.workdir }))).code).toBe('SESSION_EXISTS')
    world = await world.reopen()
    expect((await rejection(() => world.sessions.create({ id: 'taken' }))).code).toBe('SESSION_EXISTS')
    const reopened = await world.sessions.open(project.id)
    expect((await reopened.records()).filter((record) => record.type === 'session/created')).toHaveLength(1)
    expect(reopened.fold().meta).toMatchObject({ kind: 'project', workdir: world.workdir })
  })
})

describe('进程被强杀后悬空的一轮', () => {
  it('重开时最后一轮还是 streaming:先给这一轮没答的卡补 permission/answered by interrupted,再补 run/end failed Interrupted;status 不再说在跑;再开不再补', async () => {
    const ledger = await SessionLedger.open(world.storage, 'crashed')
    await ledger.append({ type: 'session/created', data: { kind: 'coding', workdir: world.workdir } })
    await ledger.append({ type: 'message/user', data: { id: 'u1', branchId: ROOT_BRANCH_ID, content: '写个文件', attachments: [], source: 'user' } })
    await ledger.append({ type: 'run/start', data: { runId: 'r1', branchId: ROOT_BRANCH_ID, userMessageId: 'u1', providerId: 'fake', modelId: 'fake-1', environmentHash: 'h', environment: { blocks: [] } } })
    await ledger.append({ type: 'permission/asked', data: { runId: 'r1', requestId: 'perm-done', toolCallId: 'w0', title: 'write a', effects: ['fs_write'] } })
    await ledger.append({ type: 'permission/answered', data: { requestId: 'perm-done', decision: 'allow', by: 'user' } })
    await ledger.append({ type: 'toolCall/call', data: { runId: 'r1', requestIndex: 0, id: 'w1', toolId: 'write', args: { path: 'a.txt', content: 'A' } } })
    await ledger.append({ type: 'permission/asked', data: { runId: 'r1', requestId: 'perm-w1', toolCallId: 'w1', title: 'write b', effects: ['fs_write'] } })
    await ledger.close()
    world = await world.reopen()
    const before = 8
    const session = await world.sessions.open('crashed')
    const records = await session.records()
    expect(records.slice(before).map((r) => [r.type, r.data])).toEqual([
      ['permission/answered', { requestId: 'perm-w1', decision: 'deny', by: 'interrupted' }],
      ['run/end', { runId: 'r1', outcome: 'failed', error: { name: 'Interrupted', message: '后端重启时这一轮没有收场' } }],
    ])
    expect(session.status()).toEqual({ running: false, pendingPermissions: 0, lastRunOutcome: 'failed' })
    expect(session.pendingPermissions()).toEqual([])
    expect(world.sessions.list().find((row) => row.meta.id === 'crashed')?.lastSeq).toBe(records.length)

    world = await world.reopen()
    const again = await world.sessions.open('crashed')
    expect(await again.records()).toHaveLength(records.length)
    expect(again.status()).toEqual({ running: false, pendingPermissions: 0, lastRunOutcome: 'failed' })
  })
})

describe('项目与线程', () => {
  it('project 带 workdir 建得成:折账与卡片 kind 是 project,没有父也没有序号;不给 kind 带父就推成 coding', async () => {
    const project = await world.sessions.create({ kind: 'project', title: '登录重构', workdir: world.workdir })
    expect(project.fold().meta).toMatchObject({ kind: 'project', workdir: world.workdir })
    expect(project.environment()).toMatchObject({ kind: 'project', workdir: world.workdir, parentSessionId: null, ordinal: null })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    expect(thread.fold().meta).toMatchObject({ kind: 'coding', workdir: world.workdir, parentSessionId: project.id, ordinal: 1 })
    const cards = (await listCards()).items
    expect(cards.find((card) => card.id === project.id)).toMatchObject({ kind: 'project', title: '登录重构', workdir: world.workdir, parentSessionId: null, ordinal: null })
    expect(cards.find((card) => card.id === thread.id)).toMatchObject({ kind: 'coding', workdir: world.workdir, parentSessionId: project.id, ordinal: 1 })
  })

  it('六条建会话规矩各拒一例,都是契约错误码;被拒的会话不留目录也不进索引', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    const gone = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await gone.appendMeta({ type: 'session/deleted', data: {} })
    const chat = await world.sessions.create({})
    const elsewhere = path.join(world.root, 'elsewhere')
    const cases: Array<[string, () => Promise<unknown>, string]> = [
      ['no-workdir', () => world.sessions.create({ id: 'no-workdir', kind: 'project' }), 'PROJECT_WITHOUT_WORKDIR'],
      ['with-parent', () => world.sessions.create({ id: 'with-parent', kind: 'project', workdir: world.workdir, parentSessionId: project.id }), 'PROJECT_WITH_PARENT'],
      ['chat-child', () => world.sessions.create({ id: 'chat-child', kind: 'chat', parentSessionId: project.id }), 'PARENT_NOT_ALLOWED'],
      ['ghost-parent', () => world.sessions.create({ id: 'ghost-parent', parentSessionId: 'ghost' }), 'PARENT_NOT_FOUND'],
      ['deleted-parent', () => world.sessions.create({ id: 'deleted-parent', parentSessionId: gone.id }), 'PARENT_NOT_FOUND'],
      ['thread-child', () => world.sessions.create({ id: 'thread-child', parentSessionId: thread.id }), 'PARENT_NOT_PROJECT'],
      ['chat-parent', () => world.sessions.create({ id: 'chat-parent', parentSessionId: chat.id }), 'PARENT_NOT_PROJECT'],
      ['other-workdir', () => world.sessions.create({ id: 'other-workdir', parentSessionId: project.id, workdir: elsewhere }), 'THREAD_WORKDIR_MISMATCH'],
    ]
    for (const [id, create, code] of cases) {
      expect((await rejection(create)).code, id).toBe(code)
      expect(world.sessions.exists(id)).toBe(false)
      await expect(fs.stat(world.storage.pathOf('sessions', id))).rejects.toThrow()
    }
    const same = await world.sessions.create({ parentSessionId: project.id, workdir: world.workdir })
    expect(same.fold().meta).toMatchObject({ workdir: world.workdir, ordinal: 2 })
  })

  it('序号 ordinal 由核心按建立顺序排:同时建也是 1、2、3,删了的照样占号不复用;每个项目各自从 1 数', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const other = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const [t1, t2, t3] = await Promise.all(['T1', 'T2', 'T3'].map((title) => world.sessions.create({ title, parentSessionId: project.id })))
    expect([t1, t2, t3].map((thread) => thread.fold().meta.ordinal)).toEqual([1, 2, 3])
    await t3.appendMeta({ type: 'session/deleted', data: {} })
    const t4 = await world.sessions.create({ title: 'T4', parentSessionId: project.id })
    expect(t4.fold().meta.ordinal).toBe(4)
    const otherThread = await world.sessions.create({ parentSessionId: other.id })
    expect(otherThread.fold().meta.ordinal).toBe(1)
    const created = (await world.sessions.readLedger(t4.id)).find((record) => record.type === 'session/created')
    expect(created?.data).toEqual({ kind: 'coding', title: 'T4', workdir: world.workdir, parentSessionId: project.id, ordinal: 4 })
  })

  it('session.list 给 parent 只列这个项目没删的线程、按序号排(不按最近更新);线程的环境带父 id 与序号', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const other = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const t1 = await world.sessions.create({ title: 'T1', parentSessionId: project.id })
    const t2 = await world.sessions.create({ title: 'T2', parentSessionId: project.id })
    const t3 = await world.sessions.create({ title: 'T3', parentSessionId: project.id })
    await world.sessions.create({ title: '别的项目的', parentSessionId: other.id })
    await t3.appendMeta({ type: 'session/deleted', data: {} })
    world.clock.advance(1_000)
    await world.sessions.rename(t2.id, 'T2 改过', 'user')
    expect((await listCards()).items[0].id).toBe(t2.id)
    const page = await listCards({ parent: project.id })
    expect(page.items.map((card) => [card.title, card.ordinal, card.parentSessionId])).toEqual([['T1', 1, project.id], ['T2 改过', 2, project.id]])
    expect(page.nextCursor).toBeNull()
    expect((await listCards({ parent: t1.id })).items).toEqual([])
    expect(t1.environment()).toMatchObject({ kind: 'coding', workdir: world.workdir, parentSessionId: project.id, ordinal: 1 })
  })

  it('主 Run 不等线程,中止互不影响:项目挂着时线程跑完一轮;中止项目,线程的收场仍是 completed;反过来也一样', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    await project.send({ text: '!hang' })
    await thread.send({ text: '你好' })
    expect((await thread.idle())?.outcome).toBe('completed')
    expect(project.status()).toEqual({ running: true, pendingPermissions: 0, lastRunOutcome: null })
    expect(project.abort('user')).toBe(true)
    expect((await project.idle())?.outcome).toBe('aborted')
    expect(project.status()).toEqual({ running: false, pendingPermissions: 0, lastRunOutcome: 'aborted' })
    expect(thread.status()).toEqual({ running: false, pendingPermissions: 0, lastRunOutcome: 'completed' })

    await thread.send({ text: '!hang' })
    await project.send({ text: '在吗' })
    expect((await project.idle())?.outcome).toBe('completed')
    expect(thread.status().running).toBe(true)
    expect(thread.abort('user')).toBe(true)
    await thread.idle()
    expect(thread.status()).toEqual({ running: false, pendingPermissions: 0, lastRunOutcome: 'aborted' })
    expect(project.status()).toEqual({ running: false, pendingPermissions: 0, lastRunOutcome: 'completed' })
  })
})
