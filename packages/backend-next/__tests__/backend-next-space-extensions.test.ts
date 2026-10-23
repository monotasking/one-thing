import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { agentContract } from '@onething/contract/agent'
import type { JobState } from '@onething/contract/job-fold'
import type { Workflow } from '@onething/contract/job-records'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { TurnBlock } from '@onething/contract/stages'
import { timerContract } from '@onething/contract/timer'
import { createManualClock } from '@onething/backend-next/clock'
import { defineExtension, type ExtensionApi, type ExtensionDefinition, type ExtensionStorageSpace } from '@onething/backend-next/extension'
import type { Session } from '@onething/backend-next/session'
import { agentExtension } from '../extensions/agent/agent-extension.js'
import { threadsExtension } from '../extensions/threads/threads-extension.js'
import { timerExtension } from '../extensions/timer/timer-extension.js'
import { buildWorld, type World } from '../session/__tests__/session-world.js'

const MINUTE = 60_000
const START = Date.parse('2026-10-18T03:02:30Z')

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const channel = (peer: string) => ({ id: 'im', peer: { kind: 'user' as const, id: peer } })
const sendCall = (args: Record<string, unknown>): string => `!tool project_send ${JSON.stringify(args)}`
const runBlocks = (records: readonly SealedSessionRecord[]): readonly TurnBlock[] => records.flatMap((record) => (record.type === 'run/start' ? record.data.environment.blocks : []))
const projectsBlock = async (session: Session): Promise<string> => String(runBlocks(await session.records()).filter((block) => block.key === 'projects').at(-1)?.text ?? '')
const toolResults = (records: readonly SealedSessionRecord[]) => records.flatMap((record) => (record.type === 'toolCall/result' ? [{ ok: record.data.ok, text: 'text' in record.data.result ? record.data.result.text : null }] : []))

const peek = (seen: (api: ExtensionApi) => void): ExtensionDefinition => defineExtension({
  manifest: { id: 'peek', name: '看', version: '0', description: '测试用:拿到 api' },
  activate(api) {
    seen(api)
  },
})

const requestSpaces = (into: Array<[string, string]>): ExtensionDefinition => defineExtension({
  manifest: { id: 'request-spaces', name: '请求的空间', version: '0', description: '测试用:记下每次请求的用途与空间' },
  activate(api) {
    api.stages.observe('request.after', (request, ctx) => { into.push([request.purpose, ctx.spaceId]) })
  },
})

async function say(w: World, session: Session, text: string): Promise<void> {
  await session.send({ text })
  await session.idle()
  w.clock.advance(MINUTE)
}

async function waitFor(condition: () => boolean | Promise<boolean>, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function jobOf(w: World, jobId: string): Promise<JobState> {
  return (await w.jobs.get(jobId)).job
}

const clientOf = (w: World): Client => new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))

const OPENS_A_CHAT: Workflow = { id: 'opens-a-chat', start: 'go', nodes: { go: { kind: 'run', session: { create: { kind: 'chat', title: 'Job 开的' } }, message: '开张', next: 'sum' }, sum: { kind: 'call', prompt: '总结:{{nodes.go.output}}', next: null } } }
const HOLDS: Workflow = { id: 'holds', start: 'hold', nodes: { hold: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }

describe('§7.2 会话按空间看', () => {
  it('api.sessions.list 给了 spaceId 只列那个空间的、不给列所有空间的;spaceOf 答会话所在的空间;线程跟着项目落在项目的空间', async () => {
    let api: ExtensionApi | null = null
    const w = world = await buildWorld({ extensions: [agentExtension, threadsExtension, peek((seen) => { api = seen })] })
    await w.spaces.create({ id: 'work', name: '工作' })
    const home = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '家里的项目' })
    const office = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '公司的项目', spaceId: 'work' })
    const thread = await w.sessions.create({ parentSessionId: office.id, title: '线程' })
    const ids = async (filter?: { spaceId?: string }): Promise<string[]> => (await api!.sessions.list(filter)).map((card) => card.id).sort()
    expect(await ids({ spaceId: 'work' })).toEqual([office.id, thread.id].sort())
    expect(await ids({ spaceId: 'default' })).toEqual([home.id])
    expect(await ids()).toEqual([home.id, office.id, thread.id].sort())
    expect([api!.sessions.spaceOf(home.id), api!.sessions.spaceOf(office.id), api!.sessions.spaceOf(thread.id)]).toEqual(['default', 'work', 'work'])
    expect((await api!.sessions.children(office.id)).map((card) => [card.id, card.spaceId])).toEqual([[thread.id, 'work']])
  })

  it('项目块只列同一个空间的项目;project_send 按标题或会话 id 都对不上别的空间的项目,同一个空间的照常转', async () => {
    const w = world = await buildWorld({ extensions: [agentExtension, threadsExtension] })
    await w.spaces.create({ id: 'work', name: '工作' })
    await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '家里的项目' })
    const office = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '公司的项目', spaceId: 'work' })
    const imHome = await w.sessions.create({ channel: channel('wx-1') })
    const imWork = await w.sessions.create({ channel: channel('wx-2'), spaceId: 'work' })
    await say(w, imHome, '有哪些项目')
    await say(w, imWork, '有哪些项目')
    expect([(await projectsBlock(imHome)).includes('家里的项目'), (await projectsBlock(imHome)).includes('公司的项目')]).toEqual([true, false])
    expect([(await projectsBlock(imWork)).includes('公司的项目'), (await projectsBlock(imWork)).includes('家里的项目')]).toEqual([true, false])

    const byId = await w.sessions.create({ channel: channel('wx-3') })
    await say(w, imHome, sendCall({ project: '公司的项目' }))
    await say(w, byId, sendCall({ project: office.id }))
    expect([...toolResults(await imHome.records()), ...toolResults(await byId.records())]).toEqual([
      { ok: false, text: expect.stringMatching(/^工具执行失败:没有叫 公司的项目 的项目;现有的项目:家里的项目\(/) },
      { ok: false, text: expect.stringMatching(new RegExp(`^工具执行失败:没有叫 ${office.id} 的项目;现有的项目:家里的项目\\(`)) },
    ])
    expect(office.fold().messages).toEqual([])

    await say(w, imWork, sendCall({ project: '公司的项目' }))
    expect(toolResults(await imWork.records())).toEqual([{ ok: true, text: '已转给 公司的项目,它的回复会自动发回这里' }])
    await waitFor(() => office.fold().messages.some((message) => message.role === 'user'))
  }, 20_000)
})

describe('agent 按空间', () => {
  it('激活带 spaceId 只改那个空间:work 的 chat 会话用 coder,缺省空间照旧内置 chat;agent.list 的 active 按 spaceId 答;不在的空间答 SPACE_NOT_FOUND', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-agent-spaces-'))
    const agents = path.join(root, 'store', 'ext', 'agent', 'truth')
    await fs.mkdir(agents, { recursive: true })
    await fs.writeFile(path.join(agents, 'coder.md'), '---\nname: coder\nkind: chat\ntools: read\n---\n你是写代码的助手。\n')
    const w = world = await buildWorld({ root, http: true, extensions: [agentExtension] })
    await w.spaces.create({ id: 'work', name: '工作' })
    const agent = clientOf(w).of(agentContract)
    await agent.commands.activate({ kind: 'chat', name: 'coder', spaceId: 'work' })
    expect((await agent.queries.list({ spaceId: 'work' })).active.chat).toBe('coder')
    expect((await agent.queries.list({})).active.chat).toBeNull()
    const atWork = await w.sessions.create({ spaceId: 'work' })
    const atHome = await w.sessions.create({})
    expect(atWork.environment().promptSystem[0].text).toBe('你是写代码的助手。')
    expect(atWork.environment().tools).toEqual(['read'])
    expect(atHome.environment().promptSystem[0].text).not.toBe('你是写代码的助手。')
    expect(atHome.environment().tools).toEqual([])
    await expect(agent.commands.activate({ kind: 'chat', name: 'coder', spaceId: 'nowhere' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(agent.queries.list({ spaceId: 'nowhere' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
  })
})

describe('§7.7 Job 与定时器落在自己的空间', () => {
  it('Job 带 spaceId:run 节点建的会话落在 Job 的空间,call 节点的辅助请求按 Job 的空间发;job.list 按 spaceId 筛;不在的空间与在删的空间不起', async () => {
    const seen: Array<[string, string]> = []
    const w = world = await buildWorld({ extensions: [requestSpaces(seen)] })
    await w.spaces.create({ id: 'work', name: '工作' })
    const job = await w.jobs.commands.start(OPENS_A_CHAT, undefined, { by: 'user', spaceId: 'work' })
    await waitFor(async () => (await jobOf(w, job.id)).status === 'completed')
    const state = await jobOf(w, job.id)
    expect(state.spaceId).toBe('work')
    expect(w.sessions.spaceOf(state.sessions.go)).toBe('work')
    expect(seen.filter(([purpose]) => purpose.startsWith('job:'))).toEqual([[`job:${job.id}/sum`, 'work']])
    expect(seen.filter(([purpose]) => purpose === 'turn').map(([, spaceId]) => spaceId)).toEqual(['work'])

    const home = await w.jobs.commands.start(HOLDS, undefined, { by: 'user', spaceId: 'default' })
    expect(w.jobs.list({ spaceId: 'work' }).items.map((card) => [card.id, card.spaceId])).toEqual([[job.id, 'work']])
    expect(w.jobs.list({ spaceId: 'default' }).items.map((card) => card.id)).toEqual([home.id])
    expect(w.jobs.list().items).toHaveLength(2)
    await expect(w.jobs.commands.start(HOLDS, undefined, { by: 'user', spaceId: 'nowhere' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
  })

  it('旧的 Job 账本(job/created 没有 spaceId 那一格)折成缺省空间;索引删了重建也是', async () => {
    const w = world = await buildWorld()
    const job = await w.jobs.commands.start(HOLDS, undefined, { by: 'user', spaceId: 'default' })
    await waitFor(async () => (await jobOf(w, job.id)).status === 'waiting')
    const ledger = path.join(w.root, 'store', 'jobs', job.id, 'ledger.jsonl')
    const lines = (await fs.readFile(ledger, 'utf8')).split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line) as { type: string; data: Record<string, unknown> })
    const created = lines.find((line) => line.type === 'job/created')!
    expect(created.data.spaceId).toBe('default')
    delete created.data.spaceId
    await fs.writeFile(ledger, lines.map((line) => JSON.stringify(line)).join('\n') + '\n')
    const reopened = world = await w.reopen()
    await fs.rm(path.join(w.root, 'store', 'jobs-index.json'), { force: true })
    const rebuilt = world = await reopened.reopen()
    expect((await jobOf(rebuilt, job.id)).spaceId).toBe('default')
    expect(rebuilt.jobs.list({ spaceId: 'default' }).items.map((card) => card.id)).toEqual([job.id])
  })

  it('定时器设置按空间:work 里配的定时器到点起的 Job 落在 work、它建的会话也在 work;缺省空间没配就不响;timer.list 按 spaceId 列', async () => {
    const w = world = await buildWorld({ extensions: [timerExtension], clock: createManualClock(START), http: true })
    await w.spaces.create({ id: 'work', name: '工作' })
    await w.settings.patch('timer', { timers: [{ id: 'five', cron: '*/5 * * * *', workflow: OPENS_A_CHAT }] }, 'work')
    const timers = clientOf(w).of(timerContract)
    expect((await timers.queries.list({ spaceId: 'work' })).timers.map((card) => card.id)).toEqual(['five'])
    expect((await timers.queries.list({})).timers).toEqual([])
    w.clock.advance(5 * MINUTE)
    await waitFor(() => w.jobs.list().items.some((card) => card.status === 'completed'))
    const [card] = w.jobs.list().items
    expect(card).toMatchObject({ spaceId: 'work', status: 'completed' })
    const state = await jobOf(w, card.id)
    expect(w.sessions.spaceOf(state.sessions.go)).toBe('work')
    expect((await w.sessions.cards({ spaceId: 'default' }))).toEqual([])
    expect((await timers.queries.list({ spaceId: 'work' })).timers[0].lastJobId).toBe(card.id)
  })
})

describe('删空间时 Job 与定时器收尾', () => {
  it('删 work:它没结束的 Job 记成取消(原因写明空间删了)、已结束的不动、别的空间的照旧等;它的定时器不再响、timer.list 答 SPACE_NOT_FOUND;缺省空间的定时器照常响', async () => {
    const w = world = await buildWorld({ extensions: [timerExtension], clock: createManualClock(START), http: true })
    await w.spaces.create({ id: 'work', name: '工作' })
    await w.settings.patch('timer', { timers: [{ id: 'tick', cron: '*/5 * * * *' }] }, 'work')
    await w.settings.patch('timer', { timers: [{ id: 'tock', cron: '*/5 * * * *' }] }, 'default')
    const done = await w.jobs.commands.start({ id: 'quick', start: 'a', nodes: { a: { kind: 'call', prompt: 'x', next: null } } }, undefined, { by: 'user', spaceId: 'work' })
    await waitFor(async () => (await jobOf(w, done.id)).status === 'completed')
    const held = await w.jobs.commands.start(HOLDS, undefined, { by: 'user', spaceId: 'work' })
    const homeHeld = await w.jobs.commands.start(HOLDS, undefined, { by: 'user', spaceId: 'default' })
    await waitFor(async () => (await jobOf(w, held.id)).status === 'waiting' && (await jobOf(w, homeHeld.id)).status === 'waiting')

    await w.spaces.delete('work')
    expect(await jobOf(w, held.id)).toMatchObject({ status: 'cancelled', endedReason: '空间 work 删了,Job 跟着取消' })
    expect((await jobOf(w, done.id)).status).toBe('completed')
    expect((await jobOf(w, homeHeld.id)).status).toBe('waiting')
    await expect(clientOf(w).of(timerContract).queries.list({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })

    w.clock.advance(10 * MINUTE)
    const fired = (await w.inbox.read()).flatMap((record) => (record.type === 'event/received' && record.data.source === 'ext:timer' ? [(record.data.payload as { spaceId: string; timerId: string })] : []))
    expect(fired.map((payload) => `${payload.spaceId}/${payload.timerId}`)).toEqual(['default/tock', 'default/tock'])
    await expect(w.jobs.commands.start(HOLDS, undefined, { by: 'user', spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
  })
})

describe('扩展按空间的文件', () => {
  const exists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false)

  it('api.storage.in(spaceId) 与 space.storage 落在 spaces/<id>/ext/<扩展>/,与共享的 api.storage、别的空间互不相干;复制空间不拷;没有的空间答 SPACE_NOT_FOUND', async () => {
    let api: ExtensionApi | null = null
    const scoped = new Map<string, ExtensionStorageSpace>()
    const notes = defineExtension({
      manifest: { id: 'notes-probe', name: '按空间记', version: '0', description: '测试用:每个空间一份文件', storage: { kinds: ['truth', 'derived'] } },
      async activate(extensionApi) {
        api = extensionApi
        await extensionApi.spaces.each((space) => { scoped.set(space.spaceId, space.storage) })
      },
    })
    const w = world = await buildWorld({ extensions: [notes] })
    await w.spaces.create({ id: 'work', name: '工作' })
    await api!.storage.in('work').writeJson('truth', 'state.json', { from: 'work' })
    await scoped.get('default')!.writeJson('derived', 'state.json', { from: 'default' })
    await api!.storage.writeJson('truth', 'state.json', { from: 'shared' })
    const store = path.join(w.root, 'store')
    expect(JSON.parse(await fs.readFile(path.join(store, 'spaces', 'work', 'ext', 'notes-probe', 'truth', 'state.json'), 'utf8'))).toEqual({ from: 'work' })
    expect(JSON.parse(await fs.readFile(path.join(store, 'spaces', 'default', 'ext', 'notes-probe', 'derived', 'state.json'), 'utf8'))).toEqual({ from: 'default' })
    expect(await scoped.get('work')!.readJson('truth', 'state.json')).toEqual({ from: 'work' })
    expect(await api!.storage.in('default').readJson('truth', 'state.json')).toBeNull()
    expect(await api!.storage.readJson('truth', 'state.json')).toEqual({ from: 'shared' })
    expect(await api!.storage.in('work').list('truth')).toEqual(['state.json'])

    await w.spaces.create({ id: 'copy', name: '抄工作', copyFrom: 'work' })
    expect(await api!.storage.in('copy').readJson('truth', 'state.json')).toBeNull()
    expect(await exists(path.join(store, 'spaces', 'copy', 'ext'))).toBe(false)
    await expect(api!.storage.in('nowhere').readJson('truth', 'state.json')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(() => api!.storage.in('nowhere').dir('truth')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
  })

  it('删空间:它的扩展文件随 spaces/<id>/ 一起删;之后经 api.storage.in 与留着的 space.storage 读写都答 SPACE_NOT_FOUND,收尾里晚到的写也拒,目录不会被重新建出来;同一个 id 再建是空的,旧的 space.storage 仍然拒', async () => {
    let api: ExtensionApi | null = null
    const scoped = new Map<string, ExtensionStorageSpace>()
    const lateWrites: unknown[] = []
    const notes = defineExtension({
      manifest: { id: 'notes-probe', name: '按空间记', version: '0', description: '测试用:每个空间一份文件,收尾时再写一次', storage: { kinds: ['truth'] } },
      async activate(extensionApi) {
        api = extensionApi
        await extensionApi.spaces.each((space) => {
          scoped.set(space.spaceId, space.storage)
          space.onDispose(async () => { lateWrites.push(await space.storage.writeJson('truth', 'late.json', { at: 'dispose' }).then(() => 'written', (err: unknown) => (err as { code?: string }).code)) })
        })
      },
    })
    const w = world = await buildWorld({ extensions: [notes] })
    await w.spaces.create({ id: 'work', name: '工作' })
    const before = scoped.get('work')!
    await before.writeJson('truth', 'state.json', { n: 1 })
    const dir = path.join(w.root, 'store', 'spaces', 'work')
    await w.spaces.delete('work')
    expect(lateWrites).toEqual(['SPACE_NOT_FOUND'])
    expect(await exists(dir)).toBe(false)
    await expect(api!.storage.in('work').writeJson('truth', 'state.json', { n: 2 })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(before.writeJson('truth', 'state.json', { n: 3 })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(before.readJson('truth', 'state.json')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(await exists(dir)).toBe(false)

    await w.spaces.create({ id: 'work', name: '又一个工作' })
    expect(await api!.storage.in('work').readJson('truth', 'state.json')).toBeNull()
    expect(await scoped.get('work')!.readJson('truth', 'state.json')).toBeNull()
    await expect(before.writeJson('truth', 'state.json', { n: 4 })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(await api!.storage.in('work').list('truth')).toEqual([])
  })
})
