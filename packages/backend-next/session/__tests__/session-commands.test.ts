import { ownYolo } from '@onething/contract/session-fold'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { buildWorld, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld({ http: true }) })
afterEach(async () => { await world.dispose() })

const overHttp = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)

async function waitFor(condition: () => boolean, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}

const ofType = <T extends SealedSessionRecord['type']>(records: readonly SealedSessionRecord[], type: T) => records.filter((r): r is Extract<SealedSessionRecord, { type: T }> => r.type === type)

function scriptWriteOutside(callId: string, file: string): void {
  world.fake.script([{ toolCalls: [{ id: callId, name: 'write', args: { path: file, content: callId } }] }, { parts: [{ kind: 'text', text: '写完了' }] }])
}

describe('YOLO 开关', () => {
  it('新会话的开关 = 设置 permissions.defaultYolo:缺省关、不记;设成开以后新会话建好就记一条 session/configured、来源写明是新建时的缺省;线程不记', async () => {
    const before = await world.sessions.create({ workdir: world.workdir })
    expect(ownYolo(before.fold().meta)).toBe(false)
    expect(ofType(await before.records(), 'session/configured')).toEqual([])
    await world.settings.patch('permissions', { defaultYolo: true })
    const after = await world.sessions.create({ workdir: world.workdir })
    expect(ownYolo(after.fold().meta)).toBe(true)
    expect(ofType(await after.records(), 'session/configured').map((r) => r.data)).toEqual([{ set: { yolo: true }, by: 'creation-default' }])
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    expect(ownYolo(project.fold().meta)).toBe(true)
    expect(ofType(await thread.records(), 'session/configured')).toEqual([])
  })

  it('切换落账、折得出、和现在一样不记;环境里的 yolo 跟着变;只影响之后的调用:等着的卡照旧等人答,之后表外的写不问、记 permission/waived', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    expect(session.task().settings.yolo).toBe(false)
    const outside = path.join(world.root, 'outside')
    scriptWriteOutside('c1', `${outside}-1.txt`)
    await session.send({ text: '写到外面' })
    await waitFor(() => session.pendingPermissions().length === 1)
    expect((await overHttp().commands.configure({ sessionId: session.id, set: { yolo: true } })).settingRows.find((row) => row.key === 'yolo')).toMatchObject({ value: true, summary: '直接动手', source: { kind: 'own' } })
    expect((await overHttp().commands.configure({ sessionId: session.id, set: { yolo: true } })).settingRows.find((row) => row.key === 'yolo')).toMatchObject({ value: true, summary: '直接动手', source: { kind: 'own' } })
    expect(ownYolo(session.fold().meta)).toBe(true)
    expect(session.task().settings.yolo).toBe(true)
    expect(session.pendingPermissions().map((p) => p.toolCallId)).toEqual(['c1'])
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    scriptWriteOutside('c2', `${outside}-2.txt`)
    await session.send({ text: '再写一个' })
    expect((await session.idle())?.outcome).toBe('completed')
    const records = await session.records()
    expect(ofType(records, 'session/configured').map((r) => r.data)).toEqual([{ set: { yolo: true }, by: 'user' }])
    expect(ofType(records, 'permission/asked').map((r) => r.data.toolCallId)).toEqual(['c1'])
    expect(ofType(records, 'permission/waived').map((r) => r.data)).toEqual([expect.objectContaining({ toolCallId: 'c2', effects: ['fs_write'], by: 'yolo' })])
    expect(session.fold().permissions.map((p) => [p.toolCallId, p.decision, p.by])).toEqual([['c1', 'allow', 'user'], ['c2', 'allow', 'yolo']])
    expect(await fs.readFile(`${outside}-2.txt`, 'utf8')).toBe('c2')
    await session.configure({ set: { yolo: false } })
    scriptWriteOutside('c3', `${outside}-3.txt`)
    await session.send({ text: '关了再写' })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'deny')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(ofType(await session.records(), 'session/configured').map((r) => r.data)).toEqual([{ set: { yolo: true }, by: 'user' }, { set: { yolo: false }, by: 'user' }])
  })

  it('线程的权限不超过项目:线程一轮跑到一半,项目关掉 YOLO,同一轮里下一次写外面就要问', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir, settings: { yolo: true } })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    const outside = path.join(world.root, 'midway')
    world.fake.script([
      { toolCalls: [{ id: 'm1', name: 'write', args: { path: `${outside}-1.txt`, content: '1' } }] },
      { toolCalls: [{ id: 'm2', name: 'bash', args: { desc: '跑命令', command: 'sleep 0.5' } }, { id: 'm3', name: 'write', args: { path: `${outside}-2.txt`, content: '2' } }] },
      { parts: [{ kind: 'text', text: '好' }] },
    ])
    await thread.send({ text: '连写两次' })
    await waitFor(() => thread.fold().permissions.some((p) => p.toolCallId === 'm2'))
    await project.configure({ set: { yolo: false } })
    await waitFor(() => thread.pendingPermissions().length === 1)
    expect(thread.pendingPermissions()[0].toolCallId).toBe('m3')
    thread.respondPermission(thread.pendingPermissions()[0].requestId, 'deny')
    expect((await thread.idle())?.outcome).toBe('completed')
    expect(thread.fold().permissions.map((p) => [p.toolCallId, p.decision, p.by])).toEqual([['m1', 'allow', 'yolo'], ['m2', 'allow', 'yolo'], ['m3', 'deny', 'user']])
    expect(await fs.stat(`${outside}-2.txt`).then(() => true, () => false)).toBe(false)
  })

  it('线程读项目的开关:项目一切换,线程的下一个调用跟着变、线程环境里的 yolo 也变;切线程整条拒 YOLO_FOLLOWS_PROJECT', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    const outside = path.join(world.root, 'thread-outside')
    scriptWriteOutside('t1', `${outside}-1.txt`)
    await thread.send({ text: '写到外面' })
    await waitFor(() => thread.pendingPermissions().length === 1)
    thread.respondPermission(thread.pendingPermissions()[0].requestId, 'deny')
    expect((await thread.idle())?.outcome).toBe('completed')
    await project.configure({ set: { yolo: true } })
    expect(thread.task().settings.yolo).toBe(true)
    scriptWriteOutside('t2', `${outside}-2.txt`)
    await thread.send({ text: '项目开了 YOLO 再写' })
    expect((await thread.idle())?.outcome).toBe('completed')
    expect(ofType(await thread.records(), 'permission/waived').map((r) => r.data.toolCallId)).toEqual(['t2'])
    expect(ownYolo(thread.fold().meta)).toBe(false)
    await expect(thread.configure({ set: { yolo: true } })).rejects.toMatchObject({ code: 'YOLO_FOLLOWS_PROJECT' })
    await expect(overHttp().commands.configure({ sessionId: thread.id, set: { yolo: true } })).rejects.toMatchObject({ code: 'YOLO_FOLLOWS_PROJECT' })
    expect(ofType(await thread.records(), 'session/configured')).toEqual([])
    await project.configure({ set: { yolo: false } })
    expect(thread.task().settings.yolo).toBe(false)
    scriptWriteOutside('t3', `${outside}-3.txt`)
    await thread.send({ text: '项目关了再写' })
    await waitFor(() => thread.pendingPermissions().length === 1)
    expect(thread.pendingPermissions()[0].toolCallId).toBe('t3')
    thread.respondPermission(thread.pendingPermissions()[0].requestId, 'deny')
    expect((await thread.idle())?.outcome).toBe('completed')
  })
})
