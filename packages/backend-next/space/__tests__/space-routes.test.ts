import { promises as fs } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { spacesContract } from '@onething/contract/spaces'
import { RELAY_EXTENSION_ID, relayExtension, type RelayExports } from '../../session/__tests__/session-relay-tools.js'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

let world: World
afterEach(async () => { await world.dispose() })

const client = (): Client => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token }))
const spacesApi = () => client().of(spacesContract)
const sessionApi = () => client().of(sessionContract)

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 1000 && !(await condition()); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(await condition()).toBe(true)
}

const ofType = <T extends SealedSessionRecord['type']>(records: readonly SealedSessionRecord[], type: T) => records.filter((r): r is Extract<SealedSessionRecord, { type: T }> => r.type === type)

describe('契约 spaces', () => {
  it('经 HTTP 列、建、改名:缺省空间排第一;建答卡片、id 不合规是 INVALID_INPUT;往不在清单里的空间建会话答 SPACE_NOT_FOUND', async () => {
    world = await buildWorld({ http: true })
    const api = spacesApi()
    expect((await api.queries.list({})).map((space) => space.id)).toEqual(['default'])
    expect(await api.commands.create({ id: 'work', name: '工作' })).toMatchObject({ id: 'work', name: '工作', copiedFrom: null, deleting: false })
    world.clock.advance(1)
    expect(await api.commands.create({ id: 'copy', name: '抄一份', copyFrom: 'work' })).toMatchObject({ copiedFrom: 'work' })
    expect(await api.commands.rename({ spaceId: 'work', name: '上班' })).toMatchObject({ id: 'work', name: '上班' })
    expect((await api.queries.list({})).map((space) => [space.id, space.name])).toEqual([['default', '默认空间'], ['work', '上班'], ['copy', '抄一份']])
    await expect(client().transport.call('spaces', 'create', { id: '../x', name: '坏' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(api.commands.delete({ spaceId: 'default' })).rejects.toMatchObject({ code: 'DEFAULT_SPACE_UNDELETABLE' })
    await expect(sessionApi().commands.create({ spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(await sessionApi().commands.create({ spaceId: 'work', title: '经 HTTP' })).toMatchObject({ id: expect.any(String) })
  })

  it('删空间连会话一起删:它每个没删的会话都软删(正在跑的一轮以 user 中止、项目的线程先于项目删),账本照旧在盘上;别的空间的会话不动;清单与按空间列的会话里都没了它', async () => {
    world = await buildWorld({ http: true })
    await world.spaces.create({ id: 'work', name: '工作' })
    const kept = await world.sessions.create({ title: '缺省空间的' })
    const keptProject = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const keptThread = await world.sessions.create({ parentSessionId: keptProject.id })
    const busy = await world.sessions.create({ title: '在跑', spaceId: 'work' })
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir, spaceId: 'work' })
    const t1 = await world.sessions.create({ parentSessionId: project.id })
    const t2 = await world.sessions.create({ parentSessionId: project.id })
    const shelved = await world.sessions.create({ title: '归档的', spaceId: 'work' })
    await shelved.archive(true)
    const alreadyGone = await world.sessions.create({ title: '早删了', spaceId: 'work' })
    await world.sessions.delete(alreadyGone.id)
    await busy.send({ text: '!hang' })
    await waitFor(() => busy.status().running)

    expect(await spacesApi().commands.delete({ spaceId: 'work' })).toEqual({ deleted: true })

    const doomed = [busy, project, t1, t2, shelved]
    for (const session of doomed) expect(session.fold().meta.deleted, session.id).toBe(true)
    const busyRecords = await busy.records()
    const [started] = ofType(busyRecords, 'run/start')
    expect(busyRecords.at(-2)).toMatchObject({ type: 'run/end', data: { runId: started.data.runId, outcome: 'aborted', by: 'user' } })
    expect(busyRecords.at(-1)?.type).toBe('session/deleted')
    expect(ofType(await alreadyGone.records(), 'session/deleted')).toHaveLength(1)
    for (const session of doomed) await expect(fs.stat(world.storage.pathOf('sessions', session.id, 'ledger.jsonl'))).resolves.toBeTruthy()
    for (const session of [kept, keptProject, keptThread]) expect(session.fold().meta.deleted).toBe(false)
    expect((await spacesApi().queries.list({})).map((space) => space.id)).toEqual(['default'])
    expect((await sessionApi().queries.list({ spaceId: 'work' })).items).toEqual([])
    expect((await sessionApi().queries.list({ archived: true, spaceId: 'work' })).items).toEqual([])
    expect((await sessionApi().queries.list({})).items.map((card) => card.id).sort()).toEqual([kept.id, keptProject.id, keptThread.id].sort())
    await expect(sessionApi().commands.create({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
  }, 20_000)

  it('删的时候线程先于项目:每个线程的 session/deleted 都记在项目的前面', async () => {
    world = await buildWorld({ http: true })
    await world.spaces.create({ id: 'work', name: '工作' })
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir, spaceId: 'work' })
    const threads = [await world.sessions.create({ parentSessionId: project.id }), await world.sessions.create({ parentSessionId: project.id })]
    const order: string[] = []
    const off = world.sessions.onAppended(({ sessionId, record }) => { if (record.type === 'session/deleted') order.push(sessionId) })
    await world.spaces.delete('work')
    off()
    expect(order.slice(0, 2).sort()).toEqual(threads.map((thread) => thread.id).sort())
    expect(order).toEqual([...order.slice(0, 2), project.id])
  })

  it('正在删的空间(还在等它的一轮收场)里:建会话、在它的项目下开线程都答 SPACE_DELETING,改名、拿它复制也拒;卡片 deleting: true;收场后删完、清单里没了', async () => {
    world = await buildWorld({ http: true, extensions: [relayExtension] })
    const gate = (world.host.exportsOf(RELAY_EXTENSION_ID) as RelayExports).gate
    await world.spaces.create({ id: 'work', name: '工作' })
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir, spaceId: 'work' })
    const waiting = await world.sessions.create({ parentSessionId: project.id })
    world.fake.script([{ toolCalls: [{ id: 'w1', name: 'relay_wait', args: {} }] }, { parts: [{ kind: 'text', text: '等完了' }] }])
    await waiting.send({ text: '等一下' })
    await gate.reached
    const deleting = spacesApi().commands.delete({ spaceId: 'work' })
    try {
      await waitFor(() => !waiting.isLive())
      expect(project.isLive()).toBe(true)
      expect(world.spaces.get('work')?.deleting).toBe(true)
      expect((await spacesApi().queries.list({})).find((space) => space.id === 'work')).toMatchObject({ deleting: true })
      await expect(sessionApi().commands.create({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
      await expect(world.sessions.create({ parentSessionId: project.id })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
      await expect(spacesApi().commands.rename({ spaceId: 'work', name: '改' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
      await expect(spacesApi().commands.create({ name: '抄', copyFrom: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
      expect(world.sessions.list({ spaceId: 'work' }).map((row) => row.meta.id).sort()).toEqual([project.id, waiting.id].sort())
    } finally {
      gate.open()
    }
    expect(await deleting).toEqual({ deleted: true })
    expect(world.sessions.list({ spaceId: 'work' }).every((row) => row.meta.deleted)).toBe(true)
    expect(world.spaces.get('work')).toBeNull()
  }, 20_000)

  it('删到一半失败:答 SPACE_DELETE_INCOMPLETE,已删的会话不回来,空间留在清单里 deleting、照旧拒往里建;再删一次接着删完', async () => {
    world = await buildWorld({ http: true })
    await world.spaces.create({ id: 'work', name: '工作' })
    const doomed = await world.sessions.create({ spaceId: 'work' })
    let failures = 1
    world.spaces.registerContent({
      name: 'flaky',
      remove: async () => {
        if (failures-- > 0) throw new Error('盘满了')
      },
    })
    await expect(spacesApi().commands.delete({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETE_INCOMPLETE', details: { step: 'flaky', reason: '盘满了' } })
    expect(doomed.fold().meta.deleted).toBe(true)
    expect((await spacesApi().queries.list({})).find((space) => space.id === 'work')).toMatchObject({ deleting: true })
    await expect(sessionApi().commands.create({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
    expect(await spacesApi().commands.delete({ spaceId: 'work' })).toEqual({ deleted: true })
    expect((await spacesApi().queries.list({})).map((space) => space.id)).toEqual(['default'])
    expect(ofType(await doomed.records(), 'session/deleted')).toHaveLength(1)
  })
})
