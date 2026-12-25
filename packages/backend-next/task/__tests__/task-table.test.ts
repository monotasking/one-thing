import { readFileSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { taskContract, type TaskRow } from '@onething/contract/task'
import { agentExtension } from '../../extensions/agent/agent-extension.js'
import { threadsExtension } from '../../extensions/threads/threads-extension.js'
import { workspaceExtension } from '../../extensions/workspace/workspace-extension.js'
import type { Session } from '../../session/session-commands.js'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

let world: World
beforeEach(async () => {
  world = await buildWorld({ extensions: [agentExtension, threadsExtension, workspaceExtension], http: true })
})
afterEach(async () => { await world.dispose() })

const client = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token }))
const tasks = () => client().of(taskContract).queries
const list = async (filter: { spaceId?: string; parentId?: string; state?: TaskRow['state'] } = {}) => (await tasks().list(filter)).items

async function waitFor(condition: () => Promise<boolean> | boolean, attempts = 600): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function bash(session: Session, id: string, args: { readonly desc?: string; readonly command: string; readonly wait?: number }): Promise<void> {
  world.fake.script([{ toolCalls: [{ id, name: 'bash', args: { desc: '跑命令', ...args } }] }, { parts: [{ kind: 'text', text: '好了' }] }])
  await session.send({ text: '跑一条命令' })
}

async function approve(session: Session): Promise<void> {
  await waitFor(() => session.pendingPermissions().length === 1)
  session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
}

describe('task.list', () => {
  it('一个项目、两个线程、一条转到后台的调用、一张待批准的卡、一个等确认的 Job:一次列全,等待原因都对', async () => {
    const project = await world.sessions.create({ kind: 'project', title: '搬家', workdir: world.workdir })
    const builder = await world.sessions.create({ parentSessionId: project.id, title: '打包' })
    const asker = await world.sessions.create({ parentSessionId: project.id, title: '清理' })
    await bash(builder, 'b1', { command: 'sleep 30', wait: 0 })
    await approve(builder)
    await builder.idle()
    world.clock.advance(5_000)
    await bash(asker, 'a1', { desc: '跑测试', command: 'npm   test' })
    await waitFor(() => asker.pendingPermissions().length === 1)
    await waitFor(() => asker.fold().permissions.length === 1)
    const askedAt = (await asker.records()).find((record: SealedSessionRecord) => record.type === 'permission/asked')!.time
    const { id: jobId } = await world.jobs.commands.start({ id: 'ship', title: '发版', start: 'ok', nodes: { ok: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitFor(async () => (await world.jobs.get(jobId)).job.status === 'waiting')
    world.clock.advance(60_000)

    const rows = await list()
    expect(rows.map((row) => [row.id, row.parentId, row.program, row.label, row.state])).toEqual([
      [project.id, null, 'session', '搬家', 'sleeping'],
      [asker.id, project.id, 'session', 'T2 清理', 'waiting'],
      [builder.id, project.id, 'session', 'T1 打包', 'sleeping'],
      [`${builder.id}#1`, builder.id, 'call', 'sleep 30', 'running'],
      [jobId, null, 'workflow', '发版', 'waiting'],
    ])
    const waiting = rows.filter((row) => row.state === 'waiting')
    expect(waiting.map((row) => row.waitingOn)).toEqual([
      { kind: 'permission', label: `等你批准:${asker.pendingPermissions()[0].title}`, since: askedAt },
      { kind: 'confirm', label: '等你确认', since: (await world.jobs.get(jobId)).job.updatedAt },
    ])
    expect(waiting[0].doing).toBe('第 1 次工具调用:bash 跑测试')
    expect(rows.filter((row) => row.state !== 'waiting').every((row) => row.waitingOn === null)).toBe(true)
    expect(rows.find((row) => row.id === builder.id)?.end).toEqual({ outcome: 'completed', code: null, summary: null })

    expect((await list({ state: 'waiting' })).map((row) => row.id)).toEqual([asker.id, jobId])
    expect((await list({ parentId: project.id })).map((row) => row.id)).toEqual([asker.id, builder.id])
    await client().of(sessionContract).commands.abort({ sessionId: asker.id })
    await asker.idle()
    expect((await list({ parentId: project.id }))[0]).toMatchObject({ id: asker.id, state: 'sleeping', waitingOn: null, doing: null, end: { outcome: 'stopped' } })
  })

  it('转到后台的调用:自己退出按退出码算成了没成,被我们停掉的是 stopped', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    for (const command of ['exit 0', 'exit 3', 'sleep 30']) {
      await bash(session, `c${command.length}`, { command, wait: 0 })
      await approve(session)
      await session.idle()
    }
    await waitFor(async () => (await list({ state: 'running' })).length === 1)
    await world.calls.stop(session.id, 3)
    expect((await list({ parentId: session.id })).map((row) => [row.label, row.state, row.end?.outcome, row.end?.code, row.end?.summary])).toEqual([
      ['exit 0', 'ended', 'completed', 0, 'exit 0'],
      ['exit 3', 'ended', 'failed', 3, 'exit 3'],
      ['sleep 30', 'ended', 'stopped', null, null],
    ])
  })

  it('重开之后没打开过的会话列成睡着,不为它读账本;归档与删掉的不列,但 describe 仍答得出', async () => {
    const kept = await world.sessions.create({ title: '留着' })
    const archived = await world.sessions.create({ title: '归档' })
    const gone = await world.sessions.create({ title: '删掉' })
    await archived.archive(true)
    await world.sessions.delete(gone.id)
    world = await world.reopen()
    expect((await list()).map((row) => [row.id, row.state, row.end])).toEqual([[kept.id, 'sleeping', null]])
    expect(world.sessions.alreadyOpen(kept.id)).toBeNull()
    expect((await tasks().describe({ id: archived.id })).row).toMatchObject({ label: '归档', state: 'sleeping' })
    expect((await tasks().describe({ id: gone.id })).row).toMatchObject({ label: '删掉', state: 'ended' })
  })

  it('有一个会话的账本坏了打不开:它列成睡着,别的照列;账本修好再打开就行,不用重启', async () => {
    const good = await world.sessions.create({ kind: 'chat', title: '好的' })
    const bad = await world.sessions.create({ kind: 'chat', title: '坏的' })
    world = await world.reopen()
    const file = world.storage.pathOf('sessions', bad.id, 'ledger.jsonl')
    const intact = readFileSync(file, 'utf8')
    writeFileSync(file, '{"seq":1,"time":1,"type":"broken","data":{}}\n')
    const opening = world.sessions.open(bad.id)
    const listedMeanwhile = list()
    await expect(opening).rejects.toThrow()
    for (const rows of [await listedMeanwhile, await list()]) {
      expect(rows.map((row) => [row.id, row.state]).sort()).toEqual([[good.id, 'sleeping'], [bad.id, 'sleeping']].sort())
    }
    writeFileSync(file, intact)
    expect((await world.sessions.open(bad.id)).id).toBe(bad.id)
  })
})

describe('task.describe', () => {
  it('会话:那一行之外带设置、打开表、内存,和会话自己算的是同一份;转到后台的调用只有那一行;没有的进程答 TASK_NOT_FOUND', async () => {
    const session = await world.sessions.create({ title: '编程', workdir: world.workdir })
    await bash(session, 'b1', { command: 'sleep 30', wait: 0 })
    await approve(session)
    await session.idle()
    const described = await tasks().describe({ id: session.id })
    const { settings, open, memory } = session.task()
    expect(described).toEqual(JSON.parse(JSON.stringify({ row: described.row, settings, settingRows: session.settingRows(), open, memory })))
    expect(described.row).toMatchObject({ id: session.id, program: 'session', label: '编程' })
    expect([described.settings?.modelId, described.settings?.workdir, described.settings?.yolo]).toEqual(['fake-1', world.workdir, false])
    expect(described.open?.calls.map((call) => call.label)).toEqual(['sleep 30'])
    expect([described.memory?.system.map((segment) => segment.id), described.memory?.turn.map((block) => block.key)]).toEqual([['agent'], ['cwd', 'host', 'background', 'date']])
    expect(await tasks().describe({ id: `${session.id}#1` })).toMatchObject({ row: { program: 'call', state: 'running' }, settings: null, settingRows: null, open: null, memory: null })
    for (const id of ['ghost', `${session.id}/ghost`, `${session.id}#9`]) await expect(tasks().describe({ id })).rejects.toMatchObject({ code: 'TASK_NOT_FOUND' })
  })
})
