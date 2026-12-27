import type { SettingRow } from '@onething/contract/task'
import { ownWorkdir } from '@onething/contract/session-fold'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { SessionTask } from '@onething/contract/stages'
import { TASK_CHANGED_SIGNAL } from '../session-commands.js'
import type { SendResult } from '../session-delivery.js'
import { RELAY_EXTENSION_ID, relayExtension, type RelayExports } from './session-relay-tools.js'
import { buildWorld, type World } from './session-world.js'

type Session = Awaited<ReturnType<World['sessions']['create']>>

let world: World
afterEach(async () => { await world.dispose() })

const overHttp = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 1000 && !(await condition()); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(await condition()).toBe(true)
}

const ofType = <T extends SealedSessionRecord['type']>(records: readonly SealedSessionRecord[], type: T) => records.filter((r): r is Extract<SealedSessionRecord, { type: T }> => r.type === type)

const listed = async (input: Parameters<ReturnType<typeof overHttp>['queries']['list']>[0] = {}): Promise<string[]> => (await overHttp().queries.list(input)).items.map((card) => card.id)

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

function scriptWrite(callId: string, file: string): void {
  world.fake.script([{ toolCalls: [{ id: callId, name: 'write', args: { path: file, content: callId } }] }, { parts: [{ kind: 'text', text: '写完了' }] }])
}

function runBash(session: Session, callId: string, command: string): Promise<SendResult> {
  world.fake.script([{ toolCalls: [{ id: callId, name: 'bash', args: { desc: '跑命令', command } }] }, { parts: [{ kind: 'text', text: '跑完了' }] }])
  return session.send({ text: `跑 ${command}` })
}

const askedCalls = async (session: Session): Promise<Array<string | undefined>> => ofType(await session.records(), 'permission/asked').map((r) => r.data.toolCallId)

async function sendFrom(from: Session, to: string, text: string): Promise<SendResult> {
  const callId = `relay-${(await from.records()).length}`
  world.fake.script([{ toolCalls: [{ id: callId, name: 'relay_send', args: { to, text } }] }, { parts: [{ kind: 'text', text: '转过去了' }] }])
  await from.send({ text: '帮我转一句' })
  await from.idle()
  const result = ofType(await from.records(), 'toolCall/result').find((r) => r.data.id === callId)
  if (result === undefined || !('text' in result.data.result) || typeof result.data.result.text !== 'string') throw new Error('relay_send 没有结果')
  return JSON.parse(result.data.result.text) as SendResult
}

describe('改名、归档、置顶', () => {
  it('rename:去掉首尾空白后记 session/renamed by user、卡片跟着变;和现在一样不记;空的或全是空白整条拒 TITLE_EMPTY、不落账', async () => {
    world = await buildWorld({ http: true })
    const session = await world.sessions.create({ title: '旧标题' })
    expect(await overHttp().commands.rename({ sessionId: session.id, title: '  新标题 \n' })).toEqual({ title: '新标题' })
    expect(await overHttp().commands.rename({ sessionId: session.id, title: '新标题' })).toEqual({ title: '新标题' })
    for (const title of ['', ' \t\n ']) await expect(overHttp().commands.rename({ sessionId: session.id, title })).rejects.toMatchObject({ code: 'TITLE_EMPTY' })
    await expect(session.rename('   ', 'user')).rejects.toMatchObject({ code: 'TITLE_EMPTY' })
    expect(ofType(await session.records(), 'session/renamed').map((r) => r.data)).toEqual([{ title: '新标题', by: 'user' }])
    expect((await overHttp().queries.list({})).items.find((card) => card.id === session.id)?.title).toBe('新标题')
  })

  it('archive:记 session/archived、和现在一样不记;list 缺省不列归档的,给 archived: true 只列归档的(false 同缺省);按 parent 列线程也一样;取消归档回到缺省列表', async () => {
    world = await buildWorld({ http: true })
    const kept = await world.sessions.create({ title: '留着' })
    const shelved = await world.sessions.create({ title: '收起来' })
    expect(await overHttp().commands.archive({ sessionId: shelved.id, archived: true })).toEqual({ archived: true })
    expect(await overHttp().commands.archive({ sessionId: shelved.id, archived: true })).toEqual({ archived: true })
    expect(await listed()).toEqual([kept.id])
    expect(await listed({ archived: false })).toEqual([kept.id])
    expect(await listed({ archived: true })).toEqual([shelved.id])
    expect((await overHttp().queries.list({ archived: true })).items[0]).toMatchObject({ id: shelved.id, archived: true })

    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const t1 = await world.sessions.create({ parentSessionId: project.id })
    const t2 = await world.sessions.create({ parentSessionId: project.id })
    await t1.archive(true)
    expect(await listed({ parent: project.id })).toEqual([t2.id])
    expect(await listed({ parent: project.id, archived: true })).toEqual([t1.id])

    expect(await overHttp().commands.archive({ sessionId: shelved.id, archived: false })).toEqual({ archived: false })
    expect(await listed()).toContain(shelved.id)
    expect(ofType(await shelved.records(), 'session/archived').map((r) => r.data)).toEqual([{ archived: true }, { archived: false }])
  })

  it('pin:记新记录 session/pinned、和现在一样不记,卡片带 pinned;list 按最近更新排时置顶的在前;重开、删掉索引重扫、旧版索引(version 1,行里没有 pinned)整份重扫后都照旧', async () => {
    world = await buildWorld({ http: true })
    const old = await world.sessions.create({ title: '老的' })
    world.clock.advance(1000)
    const middle = await world.sessions.create({ title: '中间' })
    world.clock.advance(1000)
    const fresh = await world.sessions.create({ title: '新的' })
    expect(await overHttp().commands.pin({ sessionId: old.id, pinned: true })).toEqual({ pinned: true })
    expect(await overHttp().commands.pin({ sessionId: old.id, pinned: true })).toEqual({ pinned: true })
    expect(ofType(await old.records(), 'session/pinned').map((r) => r.data)).toEqual([{ pinned: true }])
    expect(old.fold().meta.pinned).toBe(true)
    world.clock.advance(1000)
    await middle.rename('中间改', 'user')
    world.clock.advance(1000)
    await fresh.rename('新的改', 'user')
    const shown = async (): Promise<Array<[string | null, boolean]>> => (await overHttp().queries.list({})).items.map((card) => [card.title, card.pinned])
    const expected = [['老的', true], ['新的改', false], ['中间改', false]]
    expect(await shown()).toEqual(expected)
    expect(world.sessions.list().find((row) => row.meta.id === old.id)?.meta.pinned).toBe(true)

    world = await world.reopen()
    expect(await shown()).toEqual(expected)
    await fs.rm(world.storage.pathOf('sessions-index.json'))
    world = await world.reopen()
    expect(await shown()).toEqual(expected)

    const indexFile = world.storage.pathOf('sessions-index.json')
    const current = JSON.parse(await fs.readFile(indexFile, 'utf8')) as { version: number; rows: Record<string, { meta: Record<string, unknown> }> }
    expect(current.version).toBe(5)
    for (const row of Object.values(current.rows)) delete row.meta.pinned
    await fs.writeFile(indexFile, JSON.stringify({ ...current, version: 1 }))
    world = await world.reopen()
    expect(await shown()).toEqual(expected)
    expect((JSON.parse(await fs.readFile(indexFile, 'utf8')) as { version: number }).version).toBe(5)
  })
})

describe('删除', () => {
  it('删空闲的会话:答 { deleted: true, aborted: false }、最后一条是 session/deleted;list 不再列它,get 照旧读得到;之后的命令一律 SESSION_NOT_FOUND、不落账,同一个 id 不能再建', async () => {
    world = await buildWorld({ http: true })
    const session = await world.sessions.create({ id: 'gone', title: '要删的' })
    await session.send({ text: '先聊一句' })
    await session.idle()
    const firstMessage = session.fold().messages[0].id
    expect(await overHttp().commands.delete({ sessionId: 'gone' })).toEqual({ deleted: true, aborted: false })
    const records = await session.records()
    expect(records.at(-1)?.type).toBe('session/deleted')
    expect(await listed()).toEqual([])
    expect(await listed({ archived: true })).toEqual([])
    expect((await overHttp().queries.get({ sessionId: 'gone' })).meta.deleted).toBe(true)
    const http = overHttp().commands
    const attempts: Array<() => Promise<unknown>> = [
      () => http.delete({ sessionId: 'gone' }),
      () => http.rename({ sessionId: 'gone', title: '复活' }),
      () => http.archive({ sessionId: 'gone', archived: true }),
      () => http.pin({ sessionId: 'gone', pinned: true }),
      () => http.configure({ sessionId: 'gone', set: { model: { providerId: 'fake', modelId: 'fake-counted' } } }),
      () => http.configure({ sessionId: 'gone', set: { workdir: world.workdir } }),
      () => http.configure({ sessionId: 'gone', set: { yolo: true } }),
      () => http.branch({ sessionId: 'gone', fromMessageId: firstMessage }),
      () => http.send({ sessionId: 'gone', text: '还在吗' }),
    ]
    for (const attempt of attempts) await expect(attempt()).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    expect(await session.records()).toEqual(records)
    await expect(world.sessions.create({ id: 'gone' })).rejects.toMatchObject({ code: 'SESSION_EXISTS' })
  })

  it('删正在跑的会话:先以 user 中止这一轮(run/end aborted by user),别的会话排着队的轮不起,收场之后才记 session/deleted;答 aborted: true;重开后排队的轮也不起', async () => {
    world = await buildWorld({ http: true, extensions: [relayExtension] })
    const caller = await world.sessions.create({ id: 'C' })
    const target = await world.sessions.create({ id: 'S' })
    await target.send({ text: '!hang' })
    await waitFor(() => world.fake.requests.length === 1)
    const queued = await sendFrom(caller, 'S', '排着队的')
    expect(queued).toMatchObject({ queued: true })
    expect(await overHttp().commands.delete({ sessionId: 'S' })).toEqual({ deleted: true, aborted: true })
    const records = await target.records()
    const [started] = ofType(records, 'run/start')
    expect(records.at(-1)?.type).toBe('session/deleted')
    expect(records.at(-2)).toMatchObject({ type: 'run/end', data: { runId: started.data.runId, outcome: 'aborted', by: 'user' } })
    expect(ofType(records, 'run/start').map((r) => r.data.runId)).toEqual([started.data.runId])
    expect(target.status().running).toBe(false)

    world = await world.reopen()
    const reopened = await world.sessions.open('S')
    await reopened.idle()
    expect(ofType(await reopened.records(), 'run/start').map((r) => r.data.runId)).toEqual([started.data.runId])
  }, 20_000)

  it('删完之后装配处的钩子照跑:它转到后台的调用整组杀掉、登记表里没了,工具的输出目录整个删掉', async () => {
    world = await buildWorld({ http: true })
    const doomed = await world.sessions.create({ workdir: world.workdir })
    await doomed.configure({ set: { yolo: true } })
    const pidFile = path.join(world.workdir, 'doomed.pid')
    world.fake.script([{ toolCalls: [{ id: 'b1', name: 'bash', args: { desc: '跑命令', command: `echo $$ > ${pidFile}; sleep 30`, wait: 0 } }] }, { parts: [{ kind: 'text', text: '起好了' }] }])
    await doomed.send({ text: '后台跑' })
    expect((await doomed.idle())?.outcome).toBe('completed')
    const [running] = world.calls.list(doomed.id)
    expect(running).toMatchObject({ state: 'running' })
    await waitFor(() => fs.readFile(pidFile, 'utf8').then((text) => text.trim() !== '', () => false))
    const pid = Number((await fs.readFile(pidFile, 'utf8')).trim())
    const outputs = path.dirname(running.outputFile)
    await overHttp().commands.delete({ sessionId: doomed.id })
    await waitFor(() => !alive(pid) && world.calls.list(doomed.id).length === 0)
    await waitFor(() => fs.access(outputs).then(() => false, () => true))
  })

  it('项目正在删(已开始中止、还没记删除)的时候在它下面开线程:答 PARENT_NOT_FOUND,删掉的项目下不会留一个活线程', async () => {
    world = await buildWorld({ http: true, extensions: [relayExtension] })
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    world.fake.script([{ toolCalls: [{ id: 'w1', name: 'relay_wait', args: {} }] }, { parts: [{ kind: 'text', text: '等完了' }] }])
    await project.send({ text: '等一下' })
    await (world.host.exportsOf(RELAY_EXTENSION_ID) as RelayExports).gate.reached
    const deleting = world.sessions.delete(project.id)
    await waitFor(() => !project.isLive())
    expect(ofType(await project.records(), 'session/deleted')).toEqual([])
    await expect(world.sessions.create({ parentSessionId: project.id })).rejects.toMatchObject({ code: 'PARENT_NOT_FOUND' })
    ;(world.host.exportsOf(RELAY_EXTENSION_ID) as RelayExports).gate.open()
    expect(await deleting).toEqual({ deleted: true, aborted: true })
    expect(world.sessions.list({ parent: project.id })).toEqual([])
  })

  it('项目里还有没删的线程整条拒 SESSION_HAS_CHILDREN(details 列出线程)、不落账;线程都删了项目才删得掉;删了的项目下不能再开线程', async () => {
    world = await buildWorld({ http: true })
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const t1 = await world.sessions.create({ parentSessionId: project.id })
    const t2 = await world.sessions.create({ parentSessionId: project.id })
    const before = await project.records()
    await expect(overHttp().commands.delete({ sessionId: project.id })).rejects.toMatchObject({ code: 'SESSION_HAS_CHILDREN', details: { threads: [t1.id, t2.id] } })
    expect(await overHttp().commands.delete({ sessionId: t1.id })).toEqual({ deleted: true, aborted: false })
    await expect(overHttp().commands.delete({ sessionId: project.id })).rejects.toMatchObject({ code: 'SESSION_HAS_CHILDREN', details: { threads: [t2.id] } })
    expect(await project.records()).toEqual(before)
    await overHttp().commands.delete({ sessionId: t2.id })
    expect(await overHttp().commands.delete({ sessionId: project.id })).toEqual({ deleted: true, aborted: false })
    await expect(world.sessions.create({ parentSessionId: project.id })).rejects.toMatchObject({ code: 'PARENT_NOT_FOUND' })
  })
})

describe('换工作目录', () => {
  it('规矩各拒一例、都不落账:线程、有没删线程的项目、相对路径、不存在、不是目录、正在跑;项目的线程都删了就能换,之后开的线程继承新目录', async () => {
    world = await buildWorld({ http: true })
    const other = path.join(world.root, 'other')
    await fs.mkdir(other)
    const aFile = path.join(world.root, 'a-file.txt')
    await fs.writeFile(aFile, 'x')
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    const coding = await world.sessions.create({ workdir: world.workdir })
    const set = async (session: Session, workdir: string) => valueOf(await overHttp().commands.configure({ sessionId: session.id, set: { workdir } }), 'workdir')
    await expect(set(thread, other)).rejects.toMatchObject({ code: 'WORKDIR_FOLLOWS_PROJECT' })
    await expect(set(project, other)).rejects.toMatchObject({ code: 'SESSION_HAS_CHILDREN', details: { threads: [thread.id] } })
    await expect(set(coding, 'relative/dir')).rejects.toMatchObject({ code: 'WORKDIR_NOT_ABSOLUTE' })
    await expect(set(coding, path.join(world.root, 'missing'))).rejects.toMatchObject({ code: 'WORKDIR_NOT_FOUND' })
    await expect(set(coding, aFile)).rejects.toMatchObject({ code: 'WORKDIR_NOT_FOUND' })
    await coding.send({ text: '!hang' })
    await waitFor(() => coding.status().running)
    await expect(set(coding, other)).rejects.toMatchObject({ code: 'SESSION_RUNNING' })
    coding.abort('user')
    await coding.idle()
    for (const session of [project, thread, coding]) expect(ofType(await session.records(), 'session/configured')).toEqual([])

    await world.sessions.delete(thread.id)
    expect(await set(project, other)).toBe(other)
    const later = await world.sessions.create({ parentSessionId: project.id })
    expect(ownWorkdir(later.fold().meta)).toBe(other)
    expect(await set(coding, other)).toBe(other)
  }, 20_000)

  it('chat 会话选了工作目录就是 coding 会话:历史照旧,目录列表里也变,重开之后还是;关着的轮跑完才能选', async () => {
    world = await buildWorld({ http: true })
    const chat = await world.sessions.create({})
    await chat.send({ text: '先聊一句' })
    await chat.idle()
    const before = chat.fold().messages.length
    await chat.send({ text: '!hang' })
    await waitFor(() => chat.status().running)
    await expect(overHttp().commands.configure({ sessionId: chat.id, set: { workdir: world.workdir } })).rejects.toMatchObject({ code: 'SESSION_RUNNING' })
    expect(chat.task().identity.kind).toBe('chat')
    chat.abort('user')
    await chat.idle()
    expect(valueOf(await overHttp().commands.configure({ sessionId: chat.id, set: { workdir: world.workdir } }), 'workdir')).toBe(world.workdir)
    expect(chat.task().identity.kind).toBe('coding')
    expect(chat.fold().messages.length).toBeGreaterThanOrEqual(before)
    const { items } = await overHttp().queries.list({})
    expect(items.find((card) => card.id === chat.id)?.kind).toBe('coding')
    world = await world.reopen()
    expect((await world.sessions.fold(chat.id)).meta.kind).toBe('coding')
  }, 20_000)

  it('换完设置与内存重算(发 task.changed);之后的轮按新目录判:新目录里写不问、旧目录里写要问,旧目录记下的 bash 命令规则在新目录不算,换回去又算', async () => {
    world = await buildWorld({ http: true })
    const before = world.workdir
    const after = path.join(world.root, 'after')
    await fs.mkdir(after)
    const session = await world.sessions.create({ workdir: before })
    await runBash(session, 'b1', 'pwd -P')
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'always')
    expect((await session.idle())?.outcome).toBe('completed')
    await runBash(session, 'b2', 'pwd -P')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await askedCalls(session)).toEqual(['b1'])

    const changed: SessionTask[] = []
    world.signals.on<{ id: string }>(TASK_CHANGED_SIGNAL, (signal) => { if (signal.id === session.id) changed.push(session.task()) })
    expect(valueOf(await overHttp().commands.configure({ sessionId: session.id, set: { workdir: after } }), 'workdir')).toBe(after)
    expect(valueOf(await overHttp().commands.configure({ sessionId: session.id, set: { workdir: after } }), 'workdir')).toBe(after)
    expect(ofType(await session.records(), 'session/configured').map((r) => r.data)).toEqual([{ set: { workdir: after }, by: 'user' }])
    expect(changed.map((environment) => environment.settings.workdir)).toContain(after)
    expect(session.task().settings.workdir).toBe(after)

    scriptWrite('in-after', path.join(after, 'in-after.txt'))
    await session.send({ text: '写新目录' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await fs.readFile(path.join(after, 'in-after.txt'), 'utf8')).toBe('in-after')
    scriptWrite('in-before', path.join(before, 'in-before.txt'))
    await session.send({ text: '写旧目录' })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'deny')
    expect((await session.idle())?.outcome).toBe('completed')
    await runBash(session, 'b3', 'pwd -P')
    await waitFor(() => session.pendingPermissions().length === 1)
    expect(session.pendingPermissions()[0].title).toBe('pwd -P')
    session.respondPermission(session.pendingPermissions()[0].requestId, 'deny')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await askedCalls(session)).toEqual(['b1', 'in-before', 'b3'])

    await world.sessions.configure(session.id, { set: { workdir: before } })
    await runBash(session, 'b4', 'pwd -P')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await askedCalls(session)).toEqual(['b1', 'in-before', 'b3'])
    expect(ofType(await session.records(), 'toolCall/result').find((r) => r.data.id === 'b4')?.data.ok).toBe(true)
  }, 20_000)
})

const valueOf = ({ settingRows }: { settingRows: readonly SettingRow[] }, key: string) => settingRows.find((row) => row.key === key)?.value

describe('换模型', () => {
  it('只收模型列表里有的(不认识的模型或服务商都是 MODEL_NOT_FOUND,不落账);原先用缺省模型时照样记下,和会话记着的一样不记;环境的模型跟着变;线程能单独换', async () => {
    world = await buildWorld({ http: true })
    const session = await world.sessions.create({})
    const set = async (sessionId: string, providerId: string, modelId: string) => valueOf(await overHttp().commands.configure({ sessionId, set: { model: { providerId, modelId } } }), 'model')
    await expect(set(session.id, 'fake', 'nope')).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    await expect(set(session.id, 'nope', 'fake-1')).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    expect(await set(session.id, 'fake', 'fake-1')).toEqual({ providerId: 'fake', modelId: 'fake-1' })
    expect(await set(session.id, 'fake', 'fake-1')).toEqual({ providerId: 'fake', modelId: 'fake-1' })
    expect(await set(session.id, 'fake', 'fake-counted')).toEqual({ providerId: 'fake', modelId: 'fake-counted' })
    expect(ofType(await session.records(), 'session/configured').map((r) => r.data)).toEqual([{ set: { model: { providerId: 'fake', modelId: 'fake-1' } }, by: 'user' }, { set: { model: { providerId: 'fake', modelId: 'fake-counted' } }, by: 'user' }])
    expect([session.task().settings.providerId, session.task().settings.modelId]).toEqual(['fake', 'fake-counted'])
    expect((await overHttp().queries.list({})).items.find((card) => card.id === session.id)).toMatchObject({ providerId: 'fake', modelId: 'fake-counted' })

    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    expect(await set(thread.id, 'fake', 'fake-counted')).toEqual({ providerId: 'fake', modelId: 'fake-counted' })
    expect(thread.task().settings.modelId).toBe('fake-counted')
    expect(project.task().settings.modelId).toBe('fake-1')
  })

  it('从下一轮起生效:正在跑的这一轮每次请求都还是开始时的模型,下一轮才用新的', async () => {
    world = await buildWorld({ http: true })
    const session = await world.sessions.create({ workdir: world.workdir })
    scriptWrite('c1', path.join(world.root, 'outside.txt'))
    await session.send({ text: '写到外面' })
    await waitFor(() => session.pendingPermissions().length === 1)
    await overHttp().commands.configure({ sessionId: session.id, set: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    await session.send({ text: '下一轮' })
    expect((await session.idle())?.outcome).toBe('completed')
    const records = await session.records()
    const modelsByRun = ofType(records, 'run/start').map((start) => [
      start.data.modelId,
      ofType(records, 'request/recipe').filter((recipe) => recipe.data.runId === start.data.runId).map((recipe) => recipe.data.modelId),
    ])
    expect(modelsByRun).toEqual([['fake-1', ['fake-1', 'fake-1']], ['fake-counted', ['fake-counted']]])
    expect(world.fake.requests.map((request) => request.modelId)).toEqual(['fake-1', 'fake-1', 'fake-counted'])
  })
})
