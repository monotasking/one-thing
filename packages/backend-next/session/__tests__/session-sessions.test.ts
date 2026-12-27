import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract, type SessionCard } from '@onething/contract/session'
import type { Page } from '@onething/contract/shapes'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { noopLogger } from '@onething/backend-next/logging'
import { Picker } from '@onething/backend-next/pick'
import { SessionBusyError } from '../session-delivery.js'
import { SessionLedger } from '../session-ledger.js'
import { sessionRoutes } from '../session-routes.js'
import { Client, Transport } from '@onething/client-next/client-next'
import { buildWorld, ledgerReadsOf, type World } from './session-world.js'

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

async function waitFor(condition: () => Promise<boolean>, attempts = 200): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function listCards(input: { parent?: string; channel?: { id: string; peerId?: string }; spaceId?: string; archived?: boolean } = {}): Promise<Page<SessionCard>> {
  const response = await sessionRoutes(world.sessions, new Picker({ log: noopLogger })).request('/api/session/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  return (await response.json()) as Page<SessionCard>
}

describe('建会话的种类', () => {
  it('不给 kind 按有没有 workdir 定:有 = coding,没有 = chat;给了就照给的', async () => {
    const coding = await world.sessions.create({ workdir: world.workdir })
    const chat = await world.sessions.create({})
    const explicit = await world.sessions.create({ kind: 'coding', workdir: world.workdir })
    expect(coding.fold().meta).toMatchObject({ kind: 'coding', settings: { workdir: { value: world.workdir } } })
    expect(chat.fold().meta).toMatchObject({ kind: 'chat', settings: {} })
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
    expect(reopened.fold().meta).toMatchObject({ kind: 'project', settings: { workdir: { value: world.workdir } } })
  })

  it('会话 id 只收 1–128 个字母、数字、_ 与 -(id 拼进账本目录):带 ../、/、空格、中文、空串或超长的,进程内建拒 SESSION_ID_INVALID、契约的入参也拒(经 HTTP 是 INVALID_INPUT),store 外不多出目录;合规的照建', async () => {
    for (const id of ['../escape', 'a/b', 'a b', '会话', '', 'x'.repeat(129)]) {
      expect((await rejection(() => world.sessions.create({ id }))).code, id).toBe('SESSION_ID_INVALID')
    }
    expect(['../escape', 'a/b', '', 'T-ok_1'].map((id) => sessionContract.commands.create.input.safeParse({ id }).success)).toEqual([false, false, false, true])
    await expect(fs.stat(path.join(world.storage.pathOf('sessions'), '..', 'escape'))).rejects.toThrow()
    expect((await world.sessions.create({ id: 'T-ok_1' })).id).toBe('T-ok_1')
    expect(world.sessions.list().map((row) => row.meta.id)).toEqual(['T-ok_1'])
  })

  it('工作目录要是绝对路径(WORKDIR_NOT_ABSOLUTE)、存在且是目录(WORKDIR_NOT_FOUND),coding 与 project 都查;被拒的会话不留目录也不进索引', async () => {
    const file = path.join(world.root, 'plain.txt')
    await fs.writeFile(file, 'x')
    const cases: Array<[string, () => Promise<unknown>, string]> = [
      ['relative-coding', () => world.sessions.create({ id: 'relative-coding', kind: 'coding', workdir: 'some/dir' }), 'WORKDIR_NOT_ABSOLUTE'],
      ['relative-project', () => world.sessions.create({ id: 'relative-project', kind: 'project', workdir: './w' }), 'WORKDIR_NOT_ABSOLUTE'],
      ['missing-coding', () => world.sessions.create({ id: 'missing-coding', workdir: path.join(world.root, 'nope') }), 'WORKDIR_NOT_FOUND'],
      ['missing-project', () => world.sessions.create({ id: 'missing-project', kind: 'project', workdir: path.join(world.root, 'nope') }), 'WORKDIR_NOT_FOUND'],
      ['file-coding', () => world.sessions.create({ id: 'file-coding', workdir: file }), 'WORKDIR_NOT_FOUND'],
    ]
    for (const [id, create, code] of cases) {
      expect((await rejection(create)).code, id).toBe(code)
      expect(world.sessions.exists(id)).toBe(false)
      await expect(fs.stat(world.storage.pathOf('sessions', id))).rejects.toThrow()
    }
  })

  it('找不到会话一律答契约错误 SESSION_NOT_FOUND', async () => {
    const calls: Array<[string, () => Promise<unknown>]> = [
      ['readLedger', () => world.sessions.readLedger('ghost')],
      ['appendRecord', () => world.sessions.appendRecord('ghost', { type: 'ext/x/y', data: {} })],
      ['fold', () => world.sessions.fold('ghost')],
      ['environment', () => world.sessions.task('ghost')],
      ['rename', () => world.sessions.rename('ghost', '名字', 'user')],
      ['send', () => world.sessions.send('ghost', { text: '在吗' })],
      ['status', () => world.sessions.status('ghost')],
      ['children', () => world.sessions.children('ghost')],
    ]
    for (const [name, call] of calls) expect((await rejection(call)).code, name).toBe('SESSION_NOT_FOUND')
    expect(world.sessions.exists('ghost')).toBe(false)
  })
})

describe('进程被强杀后悬空的一轮', () => {
  it('重开时最后一轮还是 streaming:先给这一轮没答的卡补 permission/answered by interrupted,再给没收场的工具调用补失败结果,最后补 run/end failed Interrupted;status 不再说在跑;再开不再补;下一轮请求里每个 tool_use 都有 tool_result', async () => {
    const ledger = await SessionLedger.open(world.storage, 'crashed')
    await ledger.append({ type: 'session/created', data: { kind: 'coding', workdir: world.workdir } })
    await ledger.append({ type: 'message/user', data: { id: 'u1', branchId: ROOT_BRANCH_ID, content: '写个文件', attachments: [], source: 'user' } })
    await ledger.append({ type: 'run/start', data: { runId: 'r1', branchId: ROOT_BRANCH_ID, userMessageId: 'u1', origin: { sessionId: ledger.sessionId, messageId: 'u1' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'h', environment: { blocks: [] } } })
    await ledger.append({ type: 'toolCall/call', data: { runId: 'r1', requestIndex: 0, id: 'w0', toolId: 'write', args: { path: 'a.txt', content: 'A' } } })
    await ledger.append({ type: 'permission/asked', data: { runId: 'r1', requestId: 'perm-w0', toolCallId: 'w0', title: 'write a', effects: ['fs_write'] } })
    await ledger.append({ type: 'permission/answered', data: { requestId: 'perm-w0', decision: 'allow', by: 'user' } })
    await ledger.append({ type: 'toolCall/result', data: { runId: 'r1', id: 'w0', result: { text: '写好了' }, ok: true, decision: 'allow' } })
    await ledger.append({ type: 'toolCall/call', data: { runId: 'r1', requestIndex: 0, id: 'w1', toolId: 'write', args: { path: 'b.txt', content: 'B' } } })
    await ledger.append({ type: 'permission/asked', data: { runId: 'r1', requestId: 'perm-w1', toolCallId: 'w1', title: 'write b', effects: ['fs_write'] } })
    await ledger.append({ type: 'toolCall/call', data: { runId: 'r1', requestIndex: 0, id: 'r2', toolId: 'read', args: { path: 'a.txt' } } })
    await ledger.close()
    world = await world.reopen()
    const before = 11
    const session = await world.sessions.open('crashed')
    const records = await session.records()
    expect(records.slice(before).map((r) => [r.type, r.data])).toEqual([
      ['permission/answered', { requestId: 'perm-w1', decision: 'deny', by: 'interrupted' }],
      ['toolCall/result', { runId: 'r1', id: 'w1', result: { text: '后端重启时这次调用没有收场' }, ok: false }],
      ['toolCall/result', { runId: 'r1', id: 'r2', result: { text: '后端重启时这次调用没有收场' }, ok: false }],
      ['run/end', { runId: 'r1', outcome: 'failed', error: { name: 'Interrupted', message: '后端重启时这一轮没有收场' } }],
    ])
    expect(session.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'failed' })
    expect(session.pendingPermissions()).toEqual([])
    expect(world.sessions.list().find((row) => row.meta.id === 'crashed')?.lastSeq).toBe(records.length)

    world = await world.reopen()
    const again = await world.sessions.open('crashed')
    expect(await again.records()).toHaveLength(records.length)
    expect(again.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'failed' })

    await again.send({ text: '接着来' })
    expect((await again.idle())?.outcome).toBe('completed')
    const parts = world.fake.requests.at(-1)?.messages.flatMap((m) => m.content) ?? []
    const uses = parts.flatMap((p) => (p.kind === 'tool_use' ? [p.id] : []))
    const results = parts.flatMap((p) => (p.kind === 'tool_result' ? [p.toolUseId] : []))
    expect(uses).toEqual(['w0', 'w1', 'r2'])
    expect(results).toEqual(uses)
  })
})

describe('调用方给定 runId(只给 Job 用)', () => {
  it('给了 runId:这一轮的 run/start 就用它、来源可记 job:<id>;会话正忙时不并进别人的轮,抛 SessionBusyError 且不记消息;同一个 runId 再用就拒', async () => {
    world.fake.script([{ parts: [{ kind: 'text', text: '想……' }], hangUntilAbort: true }])
    const session = await world.sessions.create({ id: 'given-run' })
    const busy = await session.send({ text: '先占着' })
    await expect(session.send({ text: 'Job 的话', source: 'job:j1', runId: 'job-run-1' })).rejects.toBeInstanceOf(SessionBusyError)
    expect((await session.records()).filter((r) => r.type === 'message/user')).toHaveLength(1)
    session.abort('user')
    await session.idle()
    const sent = await session.send({ text: 'Job 的话', source: 'job:j1', runId: 'job-run-1' })
    expect(sent).toEqual({ messageId: expect.any(String), runId: 'job-run-1', steered: false, queued: false })
    await session.idle()
    const records = await session.records()
    expect(records.filter((r) => r.type === 'run/start').map((r) => r.data.runId)).toEqual([busy.runId, 'job-run-1'])
    expect(records.filter((r) => r.type === 'message/user').map((r) => r.data.source)).toEqual(['user', 'job:j1'])
    await expect(session.send({ text: '再来', runId: 'job-run-1' })).rejects.toThrow(/已经用过/)
  })
})

describe('后端收尾', () => {
  it('有卡挂着时 dispose:以 system 中止活动的一轮,2 秒内返回;账本记 permission/answered by aborted、run/end aborted by system', async () => {
    world.fake.script([{ toolCalls: [{ id: 'w1', name: 'write', args: { path: '../late.txt', content: 'x' } }] }])
    const session = await world.sessions.create({ id: 'closing', workdir: world.workdir })
    await session.send({ text: '写' })
    await waitFor(async () => (await session.records()).some((r) => r.type === 'permission/asked'))
    const reopened = await Promise.race([world.reopen(), new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 2000))])
    expect(reopened).not.toBe('timeout')
    world = reopened as World
    const records = await (await world.sessions.open('closing')).records()
    const runId = records.find((r) => r.type === 'run/start')?.data.runId
    expect(records.find((r) => r.type === 'permission/answered')?.data).toEqual({ requestId: `perm-${runId}-w1`, decision: 'deny', by: 'aborted' })
    expect(records.at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'aborted', by: 'system' } })
    await expect(fs.stat(path.join(world.root, 'late.txt'))).rejects.toThrow()
  })
})

describe('项目与线程', () => {
  it('project 带 workdir 建得成:折账与卡片 kind 是 project,没有父也没有序号;不给 kind 带父就推成 coding', async () => {
    const project = await world.sessions.create({ kind: 'project', title: '登录重构', workdir: world.workdir })
    expect(project.fold().meta).toMatchObject({ kind: 'project', settings: { workdir: { value: world.workdir } } })
    expect(project.task()).toMatchObject({ identity: { kind: 'project', parentId: null, ordinal: null }, settings: { workdir: world.workdir } })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    expect(thread.fold().meta).toMatchObject({ kind: 'coding', settings: { workdir: { value: world.workdir } }, parentSessionId: project.id, ordinal: 1 })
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
      ['with-parent', () => world.sessions.create({ id: 'with-parent', kind: 'project', workdir: world.workdir, parentSessionId: project.id }), 'PROJECT_WITH_PARENT'],
      ['chat-child', () => world.sessions.create({ id: 'chat-child', kind: 'chat', parentSessionId: project.id }), 'PARENT_NOT_ALLOWED'],
      ['ghost-parent', () => world.sessions.create({ id: 'ghost-parent', parentSessionId: 'ghost' }), 'PARENT_NOT_FOUND'],
      ['deleted-parent', () => world.sessions.create({ id: 'deleted-parent', parentSessionId: gone.id }), 'PARENT_NOT_FOUND'],
      ['thread-child', () => world.sessions.create({ id: 'thread-child', parentSessionId: thread.id }), 'PARENT_CANNOT_HAVE_THREADS'],
      ['chat-parent', () => world.sessions.create({ id: 'chat-parent', parentSessionId: chat.id }), 'PARENT_CANNOT_HAVE_THREADS'],
      ['other-workdir', () => world.sessions.create({ id: 'other-workdir', parentSessionId: project.id, workdir: elsewhere }), 'THREAD_WORKDIR_MISMATCH'],
    ]
    for (const [id, create, code] of cases) {
      expect((await rejection(create)).code, id).toBe(code)
      expect(world.sessions.exists(id)).toBe(false)
      await expect(fs.stat(world.storage.pathOf('sessions', id))).rejects.toThrow()
    }
    const same = await world.sessions.create({ parentSessionId: project.id, workdir: world.workdir })
    expect(same.fold().meta).toMatchObject({ settings: { workdir: { value: world.workdir } }, ordinal: 2 })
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
    expect(created?.data).toEqual({ kind: 'coding', spaceId: 'default', title: 'T4', workdir: world.workdir, parentSessionId: project.id, ordinal: 4 })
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
    expect(t1.task()).toMatchObject({ identity: { kind: 'coding', parentId: project.id, ordinal: 1 }, settings: { workdir: world.workdir } })
  })

  it('主 Run 不等线程,中止互不影响:项目挂着时线程跑完一轮;中止项目,线程的收场仍是 completed;反过来也一样', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    await project.send({ text: '!hang' })
    await thread.send({ text: '你好' })
    expect((await thread.idle())?.outcome).toBe('completed')
    expect(project.status()).toEqual({ running: true, runningBranches: ['main'], pendingPermissions: 0, lastRunOutcome: null })
    expect(project.abort('user')).toBe(true)
    expect((await project.idle())?.outcome).toBe('aborted')
    expect(project.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'aborted' })
    expect(thread.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'completed' })

    await thread.send({ text: '!hang' })
    await project.send({ text: '在吗' })
    expect((await project.idle())?.outcome).toBe('completed')
    expect(thread.status().running).toBe(true)
    expect(thread.abort('user')).toBe(true)
    await thread.idle()
    expect(thread.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'aborted' })
    expect(project.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'completed' })
  })
})

describe('渠道会话', () => {
  const peer = { kind: 'user' as const, id: 'peer-1', name: '小王' }

  it('建会话带 channel:session/created 记下它,折账 meta、卡片与环境都带;普通会话的卡片与环境是 null;重开后照旧(索引重扫也折得出)', async () => {
    const im = await world.sessions.create({ title: 'IM · 小王', channel: { id: 'im', peer } })
    const plain = await world.sessions.create({ title: '普通' })
    const created = (await world.sessions.readLedger(im.id)).find((record) => record.type === 'session/created')
    expect(created?.data).toEqual({ kind: 'chat', spaceId: 'default', title: 'IM · 小王', channel: { id: 'im', peer } })
    expect(im.fold().meta.channel).toEqual({ id: 'im', peer })
    expect(plain.fold().meta.channel).toBeUndefined()
    expect(im.task().identity.channel).toEqual({ id: 'im', peer })
    expect(plain.task().identity.channel).toBeNull()
    const cards = await world.sessions.cards()
    expect(cards.find((card) => card.id === im.id)?.channel).toEqual({ id: 'im', peer })
    expect(cards.find((card) => card.id === plain.id)?.channel).toBeNull()
    await fs.rm(world.storage.pathOf('sessions-index.json'))
    const reopened = await world.reopen()
    world = reopened
    expect((await reopened.sessions.cards()).find((card) => card.id === im.id)?.channel).toEqual({ id: 'im', peer })
  })

  it('session.list 给 channel 只列这个渠道的会话,再给 peerId 只列和这位对方的;删了的不列;没有 channel 照旧全列', async () => {
    const a1 = await world.sessions.create({ channel: { id: 'im', peer } })
    const a2 = await world.sessions.create({ channel: { id: 'im', peer } })
    const b = await world.sessions.create({ channel: { id: 'im', peer: { kind: 'user', id: 'peer-2' } } })
    const other = await world.sessions.create({ channel: { id: 'mail', peer } })
    await world.sessions.create({})
    const gone = await world.sessions.create({ channel: { id: 'im', peer } })
    await gone.appendMeta({ type: 'session/deleted', data: {} })
    const ids = (page: Page<SessionCard>): string[] => page.items.map((card) => card.id).sort()
    expect(ids(await listCards({ channel: { id: 'im' } }))).toEqual([a1.id, a2.id, b.id].sort())
    expect(ids(await listCards({ channel: { id: 'im', peerId: 'peer-1' } }))).toEqual([a1.id, a2.id].sort())
    expect(ids(await listCards({ channel: { id: 'mail' } }))).toEqual([other.id])
    expect(ids(await listCards({ channel: { id: 'none' } }))).toEqual([])
    expect((await listCards()).items).toHaveLength(5)
    expect((await world.sessions.cards({ channel: { id: 'im', peerId: 'peer-2' } })).map((card) => card.id)).toEqual([b.id])
  })

  it('界面经契约 session.create 带 channel 整条拒(INVALID_INPUT,只有扩展能建渠道会话),不留会话;不认识的字段同样拒;合规的照建', async () => {
    const served = await buildWorld({ http: true })
    try {
      const address = served.address
      if (address === null) throw new Error('no http')
      const client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
      await expect(client.transport.call('session', 'create', { title: '冒充', channel: { id: 'im', peer } })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
      await expect(client.transport.call('session', 'create', { title: '拼错', titel: 'x' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
      expect(await served.sessions.cards()).toEqual([])
      expect(await client.transport.call('session', 'create', { title: '正常' })).toMatchObject({ id: expect.any(String) })
      expect((await served.sessions.cards()).map((card) => [card.title, card.channel])).toEqual([['正常', null]])
    } finally {
      await served.dispose()
    }
  })
})

describe('打开一条已有的会话', () => {
  it('整本账只读一遍、每行只解析一遍:Ledger 恢复时校验 seq 读的那一遍交给折账,不再读第二遍;之后 get 与最近几条的 ledger 都不读盘', async () => {
    const session = await world.sessions.create({ id: 'read-once' })
    for (const text of ['一', '二', '三']) {
      await session.send({ text })
      await session.idle()
    }
    const lines = (await session.records()).length
    const before = session.fold()
    world = await world.reopen()
    const file = path.join(world.root, 'store', 'sessions', 'read-once', 'ledger.jsonl')
    const opened = await ledgerReadsOf(file, () => world.sessions.open('read-once'))
    expect([opened.reads, opened.parsedLines]).toEqual([1, lines])
    expect(opened.result.fold().messages).toEqual(before.messages)
    const later = await ledgerReadsOf(file, async () => [opened.result.fold(), await opened.result.records({ after: lines - 3 })] as const)
    expect([later.reads, later.parsedLines, later.result[1].map((record) => record.seq)]).toEqual([0, 0, [lines - 2, lines - 1, lines]])
  })
})

describe('分支', () => {
  const userTexts = (index: number): string[] => (world.fake.requests.at(index)?.messages ?? [])
    .filter((m) => m.role === 'user')
    .map((m) => m.content.map((p) => (p.kind === 'text' ? p.text : '')).join(''))

  it('从一条消息开分支:branch/created 记父分支、落点与标题;分支里的模型历史 = 落点(含)之前的父分支链 + 分支自己的,父分支之后的看不到;分支上再开分支沿链往上找;根分支照旧', async () => {
    const session = await world.sessions.create({ id: 'forked' })
    await session.send({ text: '一' })
    await session.idle()
    const fork = session.fold().messages[1].id
    await session.send({ text: '二' })
    await session.idle()
    const { branchId } = await session.branch({ fromMessageId: fork, title: '换个问法' })
    expect(session.fold().branches[branchId]).toEqual({ id: branchId, parentBranchId: ROOT_BRANCH_ID, fromMessageId: fork, title: '换个问法', aside: true })
    expect((await session.records()).at(-1)).toMatchObject({ type: 'branch/created', data: { branchId, parentBranchId: ROOT_BRANCH_ID, fromMessageId: fork, title: '换个问法' } })
    const sent = await session.send({ text: '二撇', source: 'job:1', branchId })
    expect(sent.steered).toBe(false)
    await session.idle()
    expect(userTexts(-1)).toEqual(['一', '二撇'])
    const records = await session.records()
    expect(records.find((r) => r.type === 'message/user' && r.data.id === sent.messageId)?.data).toMatchObject({ branchId })
    expect(records.find((r) => r.type === 'run/start' && r.data.runId === sent.runId)?.data).toMatchObject({ branchId })
    expect(session.fold().messages.at(-1)).toMatchObject({ role: 'assistant', branchId, status: 'completed' })

    const nested = await session.branch({ fromMessageId: sent.runId })
    expect(session.fold().branches[nested.branchId]).toEqual({ id: nested.branchId, parentBranchId: branchId, fromMessageId: sent.runId, aside: true })
    await session.send({ text: '二撇撇', source: 'job:1', branchId: nested.branchId })
    await session.idle()
    expect(userTexts(-1)).toEqual(['一', '二撇', '二撇撇'])

    await session.send({ text: '三' })
    await session.idle()
    expect(userTexts(-1)).toEqual(['一', '二', '三'])
  })

  it('两条分支并行各跑一轮:两条 run/start 都在、都没收场,runningBranches 两条;同一分支再发一句转插话;abort(branchId) 只停那一条(那条上模型没读到的插话接着开一轮),另一条照跑;不给分支停全部', async () => {
    const session = await world.sessions.create({ id: 'parallel' })
    await session.send({ text: '起头' })
    await session.idle()
    const fork = session.fold().messages[1].id
    const a = (await session.branch({ fromMessageId: fork })).branchId
    const b = (await session.branch({ fromMessageId: fork })).branchId
    const first = await session.send({ text: '!hang', source: 'job:1', branchId: a })
    const second = await session.send({ text: '!hang', source: 'job:1', branchId: b })
    expect(second).toMatchObject({ steered: false })
    expect(second.runId).not.toBe(first.runId)
    expect(session.status()).toEqual({ running: true, runningBranches: [a, b], pendingPermissions: 0, lastRunOutcome: 'completed' })
    const open = (await session.records()).filter((r) => r.type === 'run/start' || r.type === 'run/end').slice(-2)
    expect(open.map((r) => [r.type, r.data.runId])).toEqual([['run/start', first.runId], ['run/start', second.runId]])
    expect(session.inFlight(a)?.runId).toBe(first.runId)
    expect(session.inFlight()).toBeNull()

    expect(await session.send({ text: '插一句', source: 'job:1', branchId: a })).toEqual({ messageId: expect.any(String), runId: first.runId, steered: true, queued: false })
    expect(session.abort('user', a)).toBe(true)
    expect((await session.idle(a))?.outcome).toBe('completed')
    expect(session.status()).toMatchObject({ running: true, runningBranches: [b], lastRunOutcome: 'completed' })
    expect(session.inFlight(b)?.runId).toBe(second.runId)
    expect(session.abort('user', a)).toBe(false)

    expect(session.abort('user')).toBe(true)
    expect((await session.idle())?.outcome).toBe('aborted')
    expect(session.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'completed' })
    const ends = (await session.records()).filter((r) => r.type === 'run/end').map((r) => [r.data.runId, r.data.outcome, r.data.by])
    expect(ends.slice(-3)).toEqual([[first.runId, 'aborted', 'user'], [expect.any(String), 'completed', undefined], [second.runId, 'aborted', 'user']])
    expect((await session.records()).filter((r) => r.type === 'run/start')).toHaveLength(4)
  })

  it('落点不存在或已删除答 MESSAGE_NOT_FOUND、发到不存在的分支答 BRANCH_NOT_FOUND,都不落账;经 HTTP 开出来的分支就是当前对话,不写分支查在飞也是它', async () => {
    const ledger = await SessionLedger.open(world.storage, 'with-deleted')
    await ledger.append({ type: 'session/created', data: { kind: 'chat' } })
    await ledger.append({ type: 'message/user', data: { id: 'gone', branchId: ROOT_BRANCH_ID, content: '删掉的', attachments: [], source: 'user' } })
    await ledger.append({ type: 'message/deleted', data: { messageId: 'gone' } })
    await ledger.close()
    world = await world.reopen()
    const session = await world.sessions.open('with-deleted')
    const before = (await session.records()).length
    expect((await rejection(() => session.branch({ fromMessageId: 'gone' }))).code).toBe('MESSAGE_NOT_FOUND')
    expect((await rejection(() => session.branch({ fromMessageId: 'ghost' }))).code).toBe('MESSAGE_NOT_FOUND')
    expect((await rejection(() => session.send({ text: '在吗', branchId: 'ghost' }))).code).toBe('BRANCH_NOT_FOUND')
    expect(await session.records()).toHaveLength(before)

    const routes = sessionRoutes(world.sessions, new Picker({ log: noopLogger }))
    const post = async (route: string, body: unknown): Promise<unknown> => (await routes.request(`/api/session/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
    const sent = await session.send({ text: '留下的' })
    await session.idle()
    const { branchId } = await post('branch', { sessionId: 'with-deleted', fromMessageId: sent.messageId, title: '经 HTTP' }) as { branchId: string }
    expect(session.fold().branches[branchId]).toMatchObject({ parentBranchId: ROOT_BRANCH_ID, fromMessageId: sent.messageId, title: '经 HTTP' })
    const hung = await post('send', { sessionId: 'with-deleted', text: '!hang', branchId }) as { runId: string }
    expect(await post('inFlight', { sessionId: 'with-deleted', branchId })).toMatchObject({ runId: hung.runId })
    expect(await post('inFlight', { sessionId: 'with-deleted' })).toMatchObject({ runId: hung.runId })
    expect(await post('inFlight', { sessionId: 'with-deleted', branchId: ROOT_BRANCH_ID })).toBeNull()
    expect(await post('abort', { sessionId: 'with-deleted', branchId: ROOT_BRANCH_ID })).toEqual({ aborted: false })
    expect(await post('abort', { sessionId: 'with-deleted', branchId })).toEqual({ aborted: true })
    expect((await session.idle(branchId))?.outcome).toBe('aborted')
  })

  it('进程被强杀时两条分支都在跑:重开后两轮各补一条 run/end failed Interrupted,status 不再说在跑', async () => {
    const ledger = await SessionLedger.open(world.storage, 'crashed-branches')
    await ledger.append({ type: 'session/created', data: { kind: 'chat' } })
    await ledger.append({ type: 'message/user', data: { id: 'u0', branchId: ROOT_BRANCH_ID, content: '起头', attachments: [], source: 'user' } })
    for (const branch of ['b1', 'b2']) {
      await ledger.append({ type: 'branch/created', data: { branchId: branch, parentBranchId: ROOT_BRANCH_ID, fromMessageId: 'u0' } })
      await ledger.append({ type: 'message/user', data: { id: `u-${branch}`, branchId: branch, content: '比一比', attachments: [], source: 'user' } })
      await ledger.append({ type: 'run/start', data: { runId: `r-${branch}`, branchId: branch, userMessageId: `u-${branch}`, origin: { sessionId: ledger.sessionId, messageId: `u-${branch}` }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'h', environment: { blocks: [] } } })
    }
    await ledger.close()
    world = await world.reopen()
    const session = await world.sessions.open('crashed-branches')
    const ends = (await session.records()).filter((r) => r.type === 'run/end').map((r) => r.data)
    expect(ends).toEqual(['r-b1', 'r-b2'].map((runId) => ({ runId, outcome: 'failed', error: { name: 'Interrupted', message: '后端重启时这一轮没有收场' } })))
    expect(session.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'failed' })
  })
})

describe('空间', () => {
  it('不给 spaceId 落缺省空间 default,给了落那个空间:session/created 记下 spaceId,折账 meta、卡片都带;重开后照旧', async () => {
    await world.spaces.create({ id: 'work', name: '工作' })
    const plain = await world.sessions.create({ title: '缺省' })
    const placed = await world.sessions.create({ title: '工作里的', spaceId: 'work', workdir: world.workdir })
    const createdOf = async (id: string) => (await world.sessions.readLedger(id)).find((record) => record.type === 'session/created')?.data
    expect(await createdOf(plain.id)).toEqual({ kind: 'chat', spaceId: 'default', title: '缺省' })
    expect(await createdOf(placed.id)).toEqual({ kind: 'coding', spaceId: 'work', title: '工作里的', workdir: world.workdir })
    expect([plain.fold().meta.spaceId, placed.fold().meta.spaceId]).toEqual(['default', 'work'])
    const spaceOf = (page: Page<SessionCard>, id: string) => page.items.find((card) => card.id === id)?.spaceId
    expect([spaceOf(await listCards(), plain.id), spaceOf(await listCards(), placed.id)]).toEqual(['default', 'work'])
    world = await world.reopen()
    expect([spaceOf(await listCards(), plain.id), spaceOf(await listCards(), placed.id)]).toEqual(['default', 'work'])
  })

  it('往不在清单里的空间建拒 SPACE_NOT_FOUND,不留目录也不进索引;契约入参里 spaceId 给空串不合', async () => {
    expect((await rejection(() => world.sessions.create({ id: 'nowhere', spaceId: 'ghost' }))).code).toBe('SPACE_NOT_FOUND')
    expect(sessionContract.commands.create.input.safeParse({ spaceId: '' }).success).toBe(false)
    expect(world.sessions.exists('nowhere')).toBe(false)
    await expect(fs.stat(world.storage.pathOf('sessions', 'nowhere'))).rejects.toThrow()
  })

  it('线程的空间跟项目走:不写继承项目的,写了相同照建,写了不同拒 THREAD_SPACE_MISMATCH(不留会话);项目在别的空间时线程也在那里', async () => {
    await world.spaces.create({ id: 'work', name: '工作' })
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir, spaceId: 'work' })
    const inherited = await world.sessions.create({ parentSessionId: project.id })
    const same = await world.sessions.create({ parentSessionId: project.id, spaceId: 'work' })
    expect([inherited.fold().meta.spaceId, same.fold().meta.spaceId]).toEqual(['work', 'work'])
    expect((await rejection(() => world.sessions.create({ id: 'stray-thread', parentSessionId: project.id, spaceId: 'default' }))).code).toBe('THREAD_SPACE_MISMATCH')
    expect(world.sessions.exists('stray-thread')).toBe(false)
    const defaultProject = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    expect((await world.sessions.create({ parentSessionId: defaultProject.id })).fold().meta.spaceId).toBe('default')
  })

  it('session.list 给 spaceId 只列这个空间的,不给列所有空间的;不在清单里的空间答空;和 parent、archived 叠着筛', async () => {
    await world.spaces.create({ id: 'work', name: '工作' })
    const home = await world.sessions.create({ title: '家里' })
    const office = await world.sessions.create({ title: '公司', spaceId: 'work' })
    const shelved = await world.sessions.create({ title: '收起来', spaceId: 'work' })
    await shelved.archive(true)
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir, spaceId: 'work' })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    const ids = async (input: Parameters<typeof listCards>[0]) => (await listCards(input)).items.map((card) => card.id).sort()
    expect(await ids({ spaceId: 'default' })).toEqual([home.id].sort())
    expect(await ids({ spaceId: 'work' })).toEqual([office.id, project.id, thread.id].sort())
    expect(await ids({})).toEqual([home.id, office.id, project.id, thread.id].sort())
    expect(await ids({ spaceId: 'ghost' })).toEqual([])
    expect(await ids({ spaceId: 'work', archived: true })).toEqual([shelved.id])
    expect(await ids({ spaceId: 'work', parent: project.id })).toEqual([thread.id])
    expect(await ids({ spaceId: 'default', parent: project.id })).toEqual([])
    expect((await world.sessions.cards({ spaceId: 'work' })).map((card) => card.id).sort()).toEqual([office.id, shelved.id, project.id, thread.id].sort())
  })

  it('旧账本(session/created 没有 spaceId)折成缺省空间;旧索引(version 2,行里没有 spaceId)整份重扫,卡片带 spaceId default、索引升到 version 3', async () => {
    const ledger = await SessionLedger.open(world.storage, 'old-one')
    await ledger.append({ type: 'session/created', data: { kind: 'chat', title: '旧的' } })
    await ledger.close()
    world = await world.reopen()
    const indexFile = world.storage.pathOf('sessions-index.json')
    const current = JSON.parse(await fs.readFile(indexFile, 'utf8')) as { version: number; rows: Record<string, { meta: Record<string, unknown> }> }
    for (const row of Object.values(current.rows)) delete row.meta.spaceId
    await fs.writeFile(indexFile, JSON.stringify({ ...current, version: 2 }))
    world = await world.reopen()
    expect((await listCards({ spaceId: 'default' })).items.map((card) => [card.id, card.spaceId])).toEqual([['old-one', 'default']])
    expect((await world.sessions.open('old-one')).fold().meta.spaceId).toBe('default')
    expect((JSON.parse(await fs.readFile(indexFile, 'utf8')) as { version: number }).version).toBe(5)
  })
})
