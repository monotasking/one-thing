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
  it('新会话的开关 = 设置 permissions.defaultYolo:缺省关、不记;设成开以后新会话建好就记一条 session/yolo-changed;线程不记', async () => {
    const before = await world.sessions.create({ workdir: world.workdir })
    expect(before.fold().meta.yolo).toBe(false)
    expect(ofType(await before.records(), 'session/yolo-changed')).toEqual([])
    await world.settings.patch('permissions', { defaultYolo: true })
    const after = await world.sessions.create({ workdir: world.workdir })
    expect(after.fold().meta.yolo).toBe(true)
    expect(ofType(await after.records(), 'session/yolo-changed').map((r) => r.data)).toEqual([{ yolo: true }])
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    expect(project.fold().meta.yolo).toBe(true)
    expect(ofType(await thread.records(), 'session/yolo-changed')).toEqual([])
  })

  it('切换落账、折得出、和现在一样不记;环境里的 yolo 跟着变;只影响之后的调用:等着的卡照旧等人答,之后表外的写不问、记 permission/waived', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    expect(session.task().settings.yolo).toBe(false)
    const outside = path.join(world.root, 'outside')
    scriptWriteOutside('c1', `${outside}-1.txt`)
    await session.send({ text: '写到外面' })
    await waitFor(() => session.pendingPermissions().length === 1)
    expect(await overHttp().commands.setYolo({ sessionId: session.id, yolo: true })).toEqual({ yolo: true })
    expect(await overHttp().commands.setYolo({ sessionId: session.id, yolo: true })).toEqual({ yolo: true })
    expect(session.fold().meta.yolo).toBe(true)
    expect(session.task().settings.yolo).toBe(true)
    expect(session.pendingPermissions().map((p) => p.toolCallId)).toEqual(['c1'])
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    scriptWriteOutside('c2', `${outside}-2.txt`)
    await session.send({ text: '再写一个' })
    expect((await session.idle())?.outcome).toBe('completed')
    const records = await session.records()
    expect(ofType(records, 'session/yolo-changed').map((r) => r.data)).toEqual([{ yolo: true }])
    expect(ofType(records, 'permission/asked').map((r) => r.data.toolCallId)).toEqual(['c1'])
    expect(ofType(records, 'permission/waived').map((r) => r.data)).toEqual([expect.objectContaining({ toolCallId: 'c2', effects: ['fs_write'], by: 'yolo' })])
    expect(session.fold().permissions.map((p) => [p.toolCallId, p.decision, p.by])).toEqual([['c1', 'allow', 'user'], ['c2', 'allow', 'yolo']])
    expect(await fs.readFile(`${outside}-2.txt`, 'utf8')).toBe('c2')
    await session.setYolo(false)
    scriptWriteOutside('c3', `${outside}-3.txt`)
    await session.send({ text: '关了再写' })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'deny')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(ofType(await session.records(), 'session/yolo-changed').map((r) => r.data)).toEqual([{ yolo: true }, { yolo: false }])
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
    await project.setYolo(true)
    expect(thread.task().settings.yolo).toBe(true)
    scriptWriteOutside('t2', `${outside}-2.txt`)
    await thread.send({ text: '项目开了 YOLO 再写' })
    expect((await thread.idle())?.outcome).toBe('completed')
    expect(ofType(await thread.records(), 'permission/waived').map((r) => r.data.toolCallId)).toEqual(['t2'])
    expect(thread.fold().meta.yolo).toBe(false)
    await expect(thread.setYolo(true)).rejects.toMatchObject({ code: 'YOLO_FOLLOWS_PROJECT' })
    await expect(overHttp().commands.setYolo({ sessionId: thread.id, yolo: true })).rejects.toMatchObject({ code: 'YOLO_FOLLOWS_PROJECT' })
    expect(ofType(await thread.records(), 'session/yolo-changed')).toEqual([])
    await project.setYolo(false)
    expect(thread.task().settings.yolo).toBe(false)
    scriptWriteOutside('t3', `${outside}-3.txt`)
    await thread.send({ text: '项目关了再写' })
    await waitFor(() => thread.pendingPermissions().length === 1)
    expect(thread.pendingPermissions()[0].toolCallId).toBe('t3')
    thread.respondPermission(thread.pendingPermissions()[0].requestId, 'deny')
    expect((await thread.idle())?.outcome).toBe('completed')
  })
})
