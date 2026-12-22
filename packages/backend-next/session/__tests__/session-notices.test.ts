import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FoldedNotice } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { ExtensionApiError, defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import { createStderrLogger } from '@onething/backend-next/logging'
import { NOTICE_SIGNAL } from '../session-notices.js'
import { buildWorld, type World } from './session-world.js'
import { BOOM_SESSION, RELAY_EXTENSION_ID, SILENT_SESSION, relayCall, relayExtension, scriptedExecutor } from './session-relay-tools.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

async function waitFor(condition: () => boolean | Promise<boolean>, attempts = 1000): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function idleAll(w: World, ids: readonly string[]): Promise<void> {
  for (let round = 0; round < 3; round++) {
    for (const id of ids) {
      if (w.sessions.exists(id)) await (await w.sessions.open(id)).idle()
    }
  }
}

const noticesOf = async (w: World, id: string): Promise<readonly FoldedNotice[]> => (await w.sessions.open(id)).fold().notices

const runStartCount = (records: readonly SealedSessionRecord[]): number => records.filter((r) => r.type === 'run/start').length

describe('要授权按来源转一份:一轮里有 permission/asked、那一轮的来源是别的会话,来源会话里记一条 permission 通知', () => {
  it('T 里有 permission/asked 且那一轮的来源是 C,C 收到 permission 通知(requestId、effects、标题);答了之后照常跑完,回复不推', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    const c = await w.sessions.create({ id: 'C' })
    const t = await w.sessions.create({ id: 'T', title: '线程 T' })
    await c.send({ text: relayCall('relay_send', { to: 'T', text: relayCall('relay_danger', {}) }) })
    await waitFor(() => t.pendingPermissions().length === 1)
    await waitFor(async () => (await noticesOf(w, 'C')).length === 1)
    const [asked] = t.pendingPermissions()
    expect(await noticesOf(w, 'C')).toEqual([expect.objectContaining({ kind: 'permission', requestId: asked.requestId, effects: ['danger'], text: asked.title, from: expect.objectContaining({ sessionId: 'T', runId: asked.runId, title: '线程 T' }) })])
    expect(t.respondPermission(asked.requestId, 'allow')).toBe(true)
    await idleAll(w, ['C', 'T'])
    expect((await noticesOf(w, 'C')).map((n) => n.kind)).toEqual(['permission'])
  }, 20_000)

  it('api.sessions.notify:扩展往一个会话推状态通知,在工具里推的 from 是那次工具调用所在的会话与轮;不让那个会话跑;附件只认存在的普通文件', async () => {
    const holder: { api: ExtensionApi | null } = { api: null }
    const grabber = defineExtension({ manifest: { id: 'grabber', name: '拿 api', version: '0', description: '' }, activate: (api) => { holder.api = api } })
    const w = world = await buildWorld({ extensions: [relayExtension, grabber] })
    const c = await w.sessions.create({ id: 'C' })
    const t = await w.sessions.create({ id: 'T', title: '线程 T' })
    await t.send({ text: relayCall('relay_notify', { to: 'C', text: '线程 T 做完了' }) })
    await t.idle()
    const tRun = t.fold().messages[1]
    expect(await noticesOf(w, 'C')).toEqual([expect.objectContaining({ kind: 'status', text: '线程 T 做完了', from: { sessionId: 'T', runId: tRun.id, by: `ext:${RELAY_EXTENSION_ID}`, title: '线程 T' } })])
    await holder.api!.sessions.notify('C', { text: '工具外推的' })
    expect((await noticesOf(w, 'C')).at(-1)).toMatchObject({ kind: 'status', from: { sessionId: 'C', runId: null, by: 'ext:grabber' } })
    await expect(holder.api!.sessions.notify('C', { kind: 'file', text: '不存在的', attachments: [{ path: '/nowhere/ghost.pdf' }] })).rejects.toBeInstanceOf(ExtensionApiError)
    expect(runStartCount(await c.records())).toBe(0)
  }, 20_000)
})

describe('经渠道批授权 api.sessions.respondPermission', () => {
  const channelExt = (id: string, channels: readonly string[], holder: { api: ExtensionApi | null }) => defineExtension({
    manifest: { id, name: id, version: '0', description: '', ...(channels.length === 0 ? {} : { channels: [...channels] }) },
    activate: (api) => { holder.api = api },
  })

  it('请求所属那一轮的来源是渠道会话、调用方声明了那个渠道:批得了,账本记 by ext:<id>;别的扩展、没声明渠道的扩展、来源不是渠道会话的,一律 ExtensionApiError', async () => {
    const im = { api: null as ExtensionApi | null }
    const mail = { api: null as ExtensionApi | null }
    const plain = { api: null as ExtensionApi | null }
    const w = world = await buildWorld({ extensions: [relayExtension, channelExt('im-channel', ['im'], im), channelExt('mail-channel', ['mail'], mail), channelExt('plain', [], plain)] })
    const { id: k } = await im.api!.sessions.create({ title: 'IM 联系人', channel: { peer: { kind: 'user', id: 'u1' } } })
    const c = await w.sessions.create({ id: 'C' })
    const t = await w.sessions.create({ id: 'T' })
    const t2 = await w.sessions.create({ id: 'T2' })
    await (await w.sessions.open(k)).send({ text: relayCall('relay_send', { to: 'T', text: relayCall('relay_danger', {}) }) })
    await waitFor(async () => (await noticesOf(w, k)).some((n) => n.kind === 'permission'))
    const [fromChannel] = t.pendingPermissions()
    await expect(mail.api!.sessions.respondPermission('T', fromChannel.requestId, 'allow')).rejects.toBeInstanceOf(ExtensionApiError)
    await expect(plain.api!.sessions.respondPermission('T', fromChannel.requestId, 'allow')).rejects.toBeInstanceOf(ExtensionApiError)
    await expect(im.api!.sessions.respondPermission('T', 'perm-ghost', 'allow')).rejects.toBeInstanceOf(ExtensionApiError)
    expect(t.pendingPermissions()).toHaveLength(1)
    expect(await im.api!.sessions.respondPermission('T', fromChannel.requestId, 'allow')).toBe(true)
    await t.idle()
    expect((await t.records()).find((r) => r.type === 'permission/answered')?.data).toEqual({ requestId: fromChannel.requestId, decision: 'allow', by: 'ext:im-channel' })
    expect(await im.api!.sessions.respondPermission('T', fromChannel.requestId, 'allow')).toBe(false)

    await c.send({ text: relayCall('relay_send', { to: 'T2', text: relayCall('relay_danger', {}) }) })
    await waitFor(async () => (await noticesOf(w, 'C')).some((n) => n.kind === 'permission'))
    const [fromPlain] = t2.pendingPermissions()
    await expect(im.api!.sessions.respondPermission('T2', fromPlain.requestId, 'allow')).rejects.toBeInstanceOf(ExtensionApiError)
    expect(t2.respondPermission(fromPlain.requestId, 'deny')).toBe(true)
    await idleAll(w, [k, 'C', 'T', 'T2'])
  }, 20_000)
})

const noticeRows = (notices: readonly FoldedNotice[]) => notices.map((n) => ({ id: n.id, kind: n.kind, from: n.from, text: n.text, requestId: n.requestId, attachments: n.attachments }))

const logRows = (lines: readonly string[]) => lines.map((line) => JSON.parse(line) as { level: string; msg: string; to?: string })

describe('线程要授权另转一份给它的项目(10-24)', () => {
  it('线程那一轮的来源是 C:C 与项目 P 各收一条 permission 通知;回复与文件谁都不推;来源就是项目时项目只收一条', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    await w.sessions.create({ id: 'C', title: '微信 C' })
    await w.sessions.create({ id: 'P', kind: 'project', workdir: w.workdir, title: '项目 P' })
    const fromC = { sessionId: 'C', messageId: 'c-1' }
    const t = await w.sessions.create({ id: 'T', parentSessionId: 'P', title: '线程 T', origin: fromC })
    const all = ['T', 'C', 'P']
    await t.send({ text: relayCall('relay_danger', {}), origin: fromC })
    await waitFor(() => t.pendingPermissions().length === 1)
    await waitFor(async () => (await noticesOf(w, 'P')).some((n) => n.kind === 'permission'))
    t.respondPermission(t.pendingPermissions()[0].requestId, 'allow')
    await idleAll(w, all)
    for (const id of ['C', 'P']) expect((await noticesOf(w, id)).map((n) => [n.from.sessionId, n.kind, n.text])).toEqual([['T', 'permission', 'relay_danger {}']])

    const fromP = { sessionId: 'P', messageId: 'p-1' }
    const t2 = await w.sessions.create({ id: 'T2', parentSessionId: 'P', title: '线程 T2', origin: fromP })
    await t2.send({ text: relayCall('relay_danger', {}), origin: fromP })
    await waitFor(() => t2.pendingPermissions().length === 1)
    t2.respondPermission(t2.pendingPermissions()[0].requestId, 'allow')
    await idleAll(w, [...all, 'T2'])
    expect((await noticesOf(w, 'P')).map((n) => n.kind)).toEqual(['permission', 'permission'])
    expect((await noticesOf(w, 'C')).map((n) => n.kind)).toEqual(['permission'])
    expect(runStartCount(await (await w.sessions.open('P')).records())).toBe(0)
  }, 20_000)
})

describe('通知投递与目标会话的删除(10-24)', () => {
  it('「目标还在不在」在目标自己的写入顺序里判:查过之后、落账之前目标删完了,或目标正在删(删除已受理、session/deleted 还没记),都丢掉并记一行 warn;通知不落在 session/deleted 之后', async () => {
    const lines: string[] = []
    const w = world = await buildWorld({ log: createStderrLogger('test', (line) => { lines.push(line) }) })
    const c = await w.sessions.create({ id: 'C' })
    const d = await w.sessions.create({ id: 'D' })
    await w.sessions.create({ id: 'P' })
    const draft = { kind: 'status' as const, from: { sessionId: 'P', runId: null, by: 'core' as const }, text: '删的时候到的' }

    const open = w.sessions.open.bind(w.sessions)
    const armed = { on: true }
    vi.spyOn(w.sessions, 'open').mockImplementation(async (id) => {
      const session = await open(id)
      if (armed.on && id === 'C') {
        armed.on = false
        await w.sessions.delete('C')
      }
      return session
    })
    await w.sessions.postNotice({ sessionId: 'C' }, draft)
    const records = await c.records()
    expect(records.at(-1)?.type).toBe('session/deleted')
    expect(records.filter((r) => r.type === 'notice/posted')).toEqual([])

    await d.stopForDeletion()
    await w.sessions.postNotice({ sessionId: 'D' }, draft)
    expect((await d.records()).filter((r) => r.type === 'notice/posted')).toEqual([])
    await d.finishDeletion()

    expect(logRows(lines).filter((row) => row.level === 'warn' && row.msg.startsWith('notice dropped'))).toEqual([
      expect.objectContaining({ msg: 'notice dropped: target session is deleted or being deleted', to: 'C' }),
      expect.objectContaining({ msg: 'notice dropped: target session is deleted or being deleted', to: 'D' }),
    ])
  }, 20_000)
})
