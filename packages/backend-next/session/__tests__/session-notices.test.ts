import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FoldedNotice } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { ExtensionApiError, defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import { createStderrLogger } from '@onething/backend-next/logging'
import { NOTICE_SIGNAL, replyNoticeId } from '../session-notices.js'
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

describe('按来源回推:一轮结束时来源不是自己的会话,最终回复记成来源会话里的一条通知', () => {
  it('P 因 C 转来的话跑完:C 收到 reply 通知,文字是 P 的最终回复,from 带 P 的会话、轮与标题;发信号 session.notice;通知不让 C 跑一轮;C 下次跑时模型历史里有它(字节钉住)', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    const signals: unknown[] = []
    w.signals.on(NOTICE_SIGNAL, (payload) => { signals.push(payload) })
    const c = await w.sessions.create({ id: 'C', title: '微信 C' })
    await w.sessions.create({ id: 'P', title: '项目 P' })
    await c.send({ text: relayCall('relay_send', { to: 'P', text: '查一下日志' }) })
    await idleAll(w, ['C', 'P'])
    const p = await w.sessions.open('P')
    const pRun = p.fold().messages[1]
    const notices = await noticesOf(w, 'C')
    expect(notices).toEqual([expect.objectContaining({ kind: 'reply', branchId: 'main', from: { sessionId: 'P', runId: pRun.id, by: 'core', title: '项目 P' }, text: 'echo(1): 查一下日志', attachments: [] })])
    expect(signals).toEqual([{ sessionId: 'C', id: notices[0].id, kind: 'reply' }])
    const runsBefore = runStartCount(await c.records())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(runStartCount(await c.records())).toBe(runsBefore)
    expect(c.status().running).toBe(false)

    await c.send({ text: '那边怎么说' })
    await c.idle()
    const history = w.fake.requests.at(-1)!.messages
    const at = history.findIndex((m) => m.id === notices[0].id)
    expect(history[at]).toEqual({ id: notices[0].id, role: 'assistant', content: [{ kind: 'text', text: '【来自 项目 P】\necho(1): 查一下日志' }] })
    expect(history[at + 1]).toMatchObject({ role: 'user', content: [{ kind: 'text', text: '那边怎么说' }] })
  }, 20_000)

  it('三跳:T 的来源经 P 传下来是 C,T 跑完 C 直接收到通知;P 自己跑完也推给 C;P 收不到 T 的', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    const c = await w.sessions.create({ id: 'C' })
    await w.sessions.create({ id: 'P', title: '项目 P' })
    await c.send({ text: relayCall('relay_send', { to: 'P', text: relayCall('relay_open', { title: '线程 T', text: 'hi' }) }) })
    await idleAll(w, ['C', 'P'])
    const t = w.sessions.list().find((row) => row.meta.title === '线程 T')!.meta.id
    await idleAll(w, ['C', 'P', t])
    const notices = await noticesOf(w, 'C')
    expect(notices.map((n) => [n.from.sessionId, n.kind, n.text]).sort()).toEqual([
      ['P', 'reply', `echo(1): ${relayCall('relay_open', { title: '线程 T', text: 'hi' })}`],
      [t, 'reply', 'echo(1): hi'],
    ].sort())
    expect(await noticesOf(w, 'P')).toEqual([])
  }, 20_000)

  it('这一轮没成就推一句「这一轮没成:<一句原因>」(失败、中止、被拒);最终回复为空不推', async () => {
    const rejecter = defineExtension({
      manifest: { id: 'rejecter', name: '拒发', version: '0', description: '拒发说「拒了吧」的轮' },
      activate: (api) => { api.stages.transform('turnSetup', (setup) => (setup.userMessage.content === '拒了吧' ? { reject: { by: 'rejecter', reason: '这个活不接。后半句不进通知' } } : undefined)) },
    })
    const w = world = await buildWorld({ extensions: [relayExtension, rejecter], executors: [scriptedExecutor] })
    for (const id of ['C1', 'C2', 'C3', 'C4']) await w.sessions.create({ id })
    for (const id of [BOOM_SESSION, SILENT_SESSION, 'H', 'R']) await w.sessions.create({ id })
    await (await w.sessions.open('C1')).send({ text: relayCall('relay_send', { to: BOOM_SESSION, text: '做' }) })
    await (await w.sessions.open('C2')).send({ text: relayCall('relay_send', { to: SILENT_SESSION, text: '做' }) })
    await (await w.sessions.open('C3')).send({ text: relayCall('relay_send', { to: 'H', text: '!hang' }) })
    await (await w.sessions.open('C4')).send({ text: relayCall('relay_send', { to: 'R', text: '拒了吧' }) })
    await idleAll(w, ['C1', 'C2', 'C4', BOOM_SESSION, SILENT_SESSION, 'R'])
    await waitFor(async () => (await w.sessions.open('H')).busy())
    ;(await w.sessions.open('H')).abort('user')
    await idleAll(w, ['C3', 'H'])
    expect((await noticesOf(w, 'C1')).map((n) => n.text)).toEqual(['这一轮没成:执行体炸了'])
    expect(await noticesOf(w, 'C2')).toEqual([])
    expect((await noticesOf(w, 'C3')).map((n) => n.text)).toEqual(['这一轮没成:被中止了'])
    expect((await noticesOf(w, 'C4')).map((n) => n.text)).toEqual(['这一轮没成:这个活不接'])
  }, 20_000)

  it('权限请求也推:T 里有 permission/asked 且那一轮的来源是 C,C 收到 permission 通知(requestId、effects、标题);答了之后照常跑完再推回复', async () => {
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
    expect((await noticesOf(w, 'C')).map((n) => n.kind)).toEqual(['permission', 'reply'])
  }, 20_000)

  it('来源会话不在了(删了):只记一行 warn、丢掉,来源会话的账本不多一条', async () => {
    const lines: string[] = []
    const w = world = await buildWorld({ extensions: [relayExtension], log: createStderrLogger('test', (line) => { lines.push(line) }) })
    const c = await w.sessions.create({ id: 'C' })
    const p = await w.sessions.create({ id: 'P' })
    await c.send({ text: relayCall('relay_send', { to: 'P', text: '!hang' }) })
    await c.idle()
    await waitFor(() => p.busy())
    await c.appendMeta({ type: 'session/deleted', data: {} })
    const before = (await c.records()).length
    p.abort('user')
    await p.idle()
    expect((await c.records()).length).toBe(before)
    expect(lines.map((line) => JSON.parse(line) as { level: string; msg: string; to?: string }).filter((row) => row.level === 'warn' && row.msg.startsWith('notice dropped'))).toEqual([expect.objectContaining({ to: 'C' })])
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

describe('线程的通知另推一份给它的项目(10-24)', () => {
  it('线程那一轮的来源是 C:C 照收,项目 P 另收一条同内容的(最终回复、要授权、文件、中止);来源就是项目时项目只收一条;用户直接在线程里打字(来源是线程自己)项目也收到回复', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    await fs.writeFile(path.join(w.workdir, 'report.md'), '# 报告\n')
    await w.sessions.create({ id: 'C', title: '微信 C' })
    await w.sessions.create({ id: 'P', kind: 'project', workdir: w.workdir, title: '项目 P' })
    const fromC = { sessionId: 'C', messageId: 'c-1' }
    const t1 = await w.sessions.create({ id: 'T1', parentSessionId: 'P', title: '线程 T1', origin: fromC })
    const t2 = await w.sessions.create({ id: 'T2', parentSessionId: 'P', title: '线程 T2', origin: fromC })
    const t3 = await w.sessions.create({ id: 'T3', parentSessionId: 'P', title: '线程 T3', origin: fromC })
    const all = ['T1', 'T2', 'T3', 'C', 'P']

    await t1.send({ text: '查一下日志', origin: fromC })
    await idleAll(w, all)
    await t2.send({ text: relayCall('relay_danger', {}), origin: fromC })
    await waitFor(() => t2.pendingPermissions().length === 1)
    await waitFor(async () => (await noticesOf(w, 'P')).some((n) => n.kind === 'permission'))
    t2.respondPermission(t2.pendingPermissions()[0].requestId, 'allow')
    await idleAll(w, all)
    await t3.send({ text: relayCall('send_file', { path: 'report.md' }), origin: fromC })
    await idleAll(w, all)
    await t1.send({ text: '!hang', origin: fromC })
    await waitFor(() => t1.busy())
    t1.abort('user')
    await idleAll(w, all)

    const fromCRows = noticeRows(await noticesOf(w, 'C'))
    expect(fromCRows.map((n) => [n.from.sessionId, n.kind, n.text])).toEqual([
      ['T1', 'reply', 'echo(1): 查一下日志'],
      ['T2', 'permission', 'relay_danger {}'],
      ['T2', 'reply', 'echo(1): !tool relay_danger {}'],
      ['T3', 'file', 'report.md'],
      ['T3', 'reply', 'echo(1): !tool send_file {"path":"report.md"}'],
      ['T1', 'reply', '这一轮没成:被中止了'],
    ])
    expect(noticeRows(await noticesOf(w, 'P'))).toEqual(fromCRows.map((n) => (n.kind === 'reply' ? n : { ...n, id: expect.any(String) })))

    await t1.send({ text: '项目让你做的', origin: { sessionId: 'P', messageId: 'p-1' } })
    await idleAll(w, all)
    await t1.send({ text: '我直接在线程里说的' })
    await idleAll(w, all)
    expect((await noticesOf(w, 'C')).map((n) => n.text)).toEqual(fromCRows.map((n) => n.text))
    expect((await noticesOf(w, 'P')).slice(fromCRows.length).map((n) => [n.from.sessionId, n.kind, n.text])).toEqual([
      ['T1', 'reply', 'echo(3): 项目让你做的'],
      ['T1', 'reply', 'echo(4): 我直接在线程里说的'],
    ])
    expect(runStartCount(await (await w.sessions.open('P')).records())).toBe(0)
  }, 20_000)
})

describe('通知落账之前后端重启(10-24)', () => {
  it('run/end 已落账、推给来源与项目的回复通知还在内存里时后端重启:重开后从账本补上两条,id 由轮 id 派生;已经送到的不重复;再开几次(游标清零、每本账从头再查一遍也一样)都只一条', async () => {
    const w0 = world = await buildWorld({ extensions: [relayExtension] })
    await w0.sessions.create({ id: 'C', title: '微信 C' })
    await w0.sessions.create({ id: 'P', kind: 'project', workdir: w0.workdir, title: '项目 P' })
    const fromC = { sessionId: 'C', messageId: 'c-1' }
    const t = await w0.sessions.create({ id: 'T', parentSessionId: 'P', title: '线程 T', origin: fromC })
    await t.send({ text: '先送到的', origin: fromC })
    await idleAll(w0, ['T', 'C', 'P'])
    const delivered = t.fold().messages.filter((m) => m.role === 'assistant').map((m) => m.id)
    vi.spyOn(w0.sessions, 'postNotice').mockResolvedValue(undefined)
    await t.send({ text: '这条的通知没落账', origin: fromC })
    await t.idle()
    const runs = t.fold().messages.filter((m) => m.role === 'assistant').map((m) => m.id)
    expect((await noticesOf(w0, 'C')).map((n) => n.text)).toEqual(['echo(1): 先送到的'])

    const expected = [
      { id: replyNoticeId(delivered[0]), text: 'echo(1): 先送到的' },
      { id: replyNoticeId(runs[1]), text: 'echo(2): 这条的通知没落账' },
    ]
    const w1 = world = await w0.crash()
    for (const id of ['C', 'P']) expect((await noticesOf(w1, id)).map((n) => ({ id: n.id, text: n.text }))).toEqual(expected)
    expect((await noticesOf(w1, 'C'))[1].from).toEqual({ sessionId: 'T', runId: runs[1], by: 'core', title: '线程 T' })

    const w2 = world = await w1.reopen()
    for (const id of ['C', 'P']) expect((await noticesOf(w2, id)).map((n) => n.id)).toEqual(expected.map((n) => n.id))
    await w2.storage.writeJson(w2.storage.pathOf('sessions-relayed.json'), { version: 1, through: {} })
    const w3 = world = await w2.reopen()
    for (const id of ['C', 'P']) expect((await noticesOf(w3, id)).map((n) => n.id)).toEqual(expected.map((n) => n.id))
    expect(runStartCount(await (await w3.sessions.open('C')).records())).toBe(0)
  }, 30_000)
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
