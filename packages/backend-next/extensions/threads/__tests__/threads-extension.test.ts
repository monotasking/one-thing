import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { formatLocalTime } from '@onething/contract/session-turns'
import { threadsContract, type ThreadRow } from '@onething/contract/threads'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { defineExtension } from '@onething/backend-next/extension'
import type { Session } from '@onething/backend-next/session'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { threadsExtension } from '../threads-extension.js'

let root: string
let workdir: string
let backend: Backend
let clock: ManualClock
let fake: FakeProviderExports['provider']
let threads: ContractClient<typeof threadsContract>
let signals: Array<{ projectId: string; threadId: string; status: string; reason?: string }>

const turnProbe = { rejectThreads: false, holds: new Map<string, Promise<void>>() }
const turnProbeExtension = defineExtension({
  manifest: { id: 'turn-probe', name: '开轮探针', version: '0.0.0', description: '测试用:按开关拒掉线程的开轮;某句话登记了等待时,它的开轮停在 turnSetup 等放行。' },
  activate(api) {
    api.stages.transform('turnSetup', async (setup) => {
      if (turnProbe.rejectThreads && setup.task.identity.parentId !== null) return { reject: { by: 'turn-probe', reason: '探针拒了这一轮' } }
      const content = setup.userMessage.content
      if (typeof content === 'string') await turnProbe.holds.get(content)
      return {}
    })
  },
})

beforeEach(async () => {
  turnProbe.rejectThreads = false
  turnProbe.holds.clear()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-threads-'))
  workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
  clock = createManualClock(1_000_000)
  await assemble()
})

async function assemble(): Promise<void> {
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, threadsExtension, turnProbeExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, clock })
  fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
  const address = backend.address()!
  threads = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(threadsContract)
  signals = []
  backend.signals.on('threads.status', (payload) => { signals.push(payload as (typeof signals)[number]) })
}
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const newProject = (title = '项目') => backend.sessions.create({ kind: 'project', workdir, title })
const newThread = (project: Session, title: string) => backend.sessions.create({ parentSessionId: project.id, title })
const board = async (project: Session): Promise<readonly ThreadRow[]> => (await threads.queries.board({ sessionId: project.id })).threads
const rowOf = async (project: Session, ordinal: number): Promise<ThreadRow | undefined> => (await board(project)).find((row) => row.ordinal === ordinal)
const say = async (session: Session, text: string): Promise<void> => {
  await session.send({ text })
  await session.idle()
}
const toolResults = async (session: Session) => (await session.records())
  .flatMap((record) => (record.type === 'toolCall/result' ? [record.data as { ok: boolean; result: { text: string } }] : []))
const threadsBlock = (session: Session): string | undefined => session.task().memory.turn.find((block) => block.key === 'threads')?.text as string | undefined
const lastReminder = (): string => (fake.requests.at(-1)!.messages.filter((m) => m.role === 'system').at(-1)!.content[0] as { text: string }).text
const waitFor = async (condition: () => Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}
const userMessages = (records: readonly SealedSessionRecord[]) => records.flatMap((record) => (record.type === 'message/user' ? [record.data] : []))
const userTexts = async (session: Session): Promise<unknown[]> => userMessages(await session.records()).map((m) => m.content)
const readBlock = (session: Session, messageId: string, text: string): string => {
  const time = formatLocalTime(session.fold().messages.find((m) => m.id === messageId)!.time)
  return `[${time}] ${messageId}\n用户: ${text}`
}

describe('threads 扩展', () => {
  it('thread_open 立刻返回短号与 id、提醒不用等;主会话账本里只有那次工具调用与结果,线程的消息在线程账本;主 Run 收场时线程还在跑', async () => {
    const project = await newProject()
    await say(project, '!tool thread_open {"title":"修登录","instructions":"!hang"}')
    const [thread] = await backend.sessions.children(project.id)
    expect(thread).toMatchObject({ ordinal: 1, title: '修登录', kind: 'coding', workdir, parentSessionId: project.id })
    expect(await toolResults(project)).toEqual([{ id: expect.any(String), runId: expect.any(String), ok: true, decision: 'allow', result: { text: `线程 T1 已开,会话 id ${thread.id};指令已发过去,它在后台自己跑。结果从看板(环境块 threads)与 thread_read 来,不用等。` } }])
    const projectRecords = await project.records()
    expect(projectRecords.at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'completed' } })
    expect(userMessages(projectRecords).map((m) => m.content)).toEqual(['!tool thread_open {"title":"修登录","instructions":"!hang"}'])
    expect(await backend.sessions.status(thread.id)).toMatchObject({ running: true })
    expect(userMessages(await backend.sessions.readLedger(thread.id))).toEqual([expect.objectContaining({ content: '!hang', source: 'ext:threads' })])
    expect(await rowOf(project, 1)).toMatchObject({ status: 'running', since: null })
    const opened = await backend.sessions.open(thread.id)
    opened.abort('user')
    await opened.idle()
    expect(await rowOf(project, 1)).toMatchObject({ status: 'idle', lastRunOutcome: 'aborted' })
  })

  it('thread_open 在 coding / chat 会话里报错、thread_done / thread_blocked 在 project / 没父的会话里报错,轮照常收场、不多出线程', async () => {
    const lone = await backend.sessions.create({ workdir })
    const chat = await backend.sessions.create()
    const project = await newProject()
    const lone2 = await backend.sessions.create({ workdir })
    await Promise.all([
      say(lone, '!tool thread_open {"title":"x","instructions":"y"}'),
      say(chat, '!tool thread_open {"title":"x","instructions":"y"}'),
      say(project, '!tool thread_done {"summary":"做完了"}'),
      say(lone2, '!tool thread_blocked {"reason":"卡了"}'),
    ])
    const results = await Promise.all([lone, chat, project, lone2].map(toolResults))
    expect(results.map((list) => list.map((r) => r.ok))).toEqual([[false], [false], [false], [false]])
    expect(results[0][0].result.text).toMatch(/thread_open 只能在 project 会话里用,这个会话是 coding 会话/)
    expect(results[2][0].result.text).toMatch(/thread_done 只能在项目的线程里用/)
    expect(results[3][0].result.text).toMatch(/thread_blocked 只能在项目的线程里用/)
    for (const session of [lone, chat, project, lone2]) expect((await session.records()).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'completed' } })
    expect(await backend.sessions.children(project.id)).toEqual([])
  })

  it('thread_send 找不到短号、thread_read 读别的项目的线程:工具结果报错并列出本项目现有的线程', async () => {
    const other = await newProject('别的项目')
    const otherThread = await newThread(other, '别人的')
    const project = await newProject()
    await newThread(project, '自己的')
    const project2 = await newProject()
    await Promise.all([
      say(project, '!tool thread_send {"thread":"T9","text":"在吗"}'),
      say(project2, `!tool thread_read {"thread":"${otherThread.id}"}`),
    ])
    const [sent, read] = await Promise.all([project, project2].map(toolResults))
    expect(sent).toEqual([expect.objectContaining({ ok: false, result: { text: '工具执行失败:本项目没有线程 T9;现有的线程:T1' } })])
    expect(read).toEqual([expect.objectContaining({ ok: false, result: { text: `工具执行失败:本项目没有线程 ${otherThread.id};现有的线程:(还没有)` } })])
  })

  it('状态表的 idle / running / failed / waiting-approval 四行经看板各一例', async () => {
    const project = await newProject()
    const t1 = await newThread(project, '跑与失败')
    const t2 = await newThread(project, '要授权')
    expect((await board(project)).map((row) => [row.ordinal, row.status])).toEqual([[1, 'idle'], [2, 'idle']])

    await t1.send({ text: '!hang' })
    expect(await rowOf(project, 1)).toMatchObject({ status: 'running' })
    t1.abort('user')
    await t1.idle()
    expect(await rowOf(project, 1)).toMatchObject({ status: 'idle', lastRunOutcome: 'aborted' })
    fake.script([{ fail: { name: 'NetworkError', message: '连不上服务商' } }])
    await say(t1, '再试')
    expect(await rowOf(project, 1)).toMatchObject({ status: 'failed', reason: '连不上服务商', lastRunOutcome: 'failed' })

    await t2.send({ text: '!tool write {"path":"../a.txt","content":"A"}' })
    await waitFor(async () => (await rowOf(project, 2))?.status === 'waiting-approval')
    expect(t2.respondPermission(t2.pendingPermissions()[0].requestId, 'allow')).toBe(true)
    await t2.idle()
    expect(await rowOf(project, 2)).toMatchObject({ status: 'idle', lastRunOutcome: 'completed' })
  })

  it('中止卡在 waiting-approval 的线程:线程 1 秒内收场 aborted、卡撤掉、看板回 idle;项目照跑', async () => {
    const project = await newProject()
    const thread = await newThread(project, '要授权')
    await project.send({ text: '!hang' })
    await thread.send({ text: '!tool write {"path":"../a.txt","content":"A"}' })
    await waitFor(async () => (await rowOf(project, 1))?.status === 'waiting-approval')
    expect(thread.abort('user')).toBe(true)
    const settled = await Promise.race([thread.idle(), new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1000))])
    expect(settled).toMatchObject({ outcome: 'aborted' })
    expect(thread.pendingPermissions()).toEqual([])
    await waitFor(async () => (await rowOf(project, 1))?.status === 'idle')
    expect(await rowOf(project, 1)).toMatchObject({ status: 'idle', lastRunOutcome: 'aborted' })
    expect(await backend.sessions.status(project.id)).toEqual({ running: true, runningBranches: ['main'], pendingPermissions: 0, lastRunOutcome: null })
    expect(project.abort('user')).toBe(true)
    await project.idle()
    await say(project, '还在吗')
    expect(await backend.sessions.status(project.id)).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'completed' })
  })

  it('状态表的 blocked 与 completed 两行;线程再收到一句话旧声明作废;setStatus 完成与重开;错的会话答具名错误', async () => {
    const project = await newProject()
    const bystander = await newThread(project, '旁观')
    const stuck = await newThread(project, '卡住')
    const finisher = await newThread(project, '做完')

    await say(stuck, '!tool thread_blocked {"reason":"要你定用哪个库"}')
    const declaredAt = (await stuck.records()).find((record) => record.type === 'ext/threads/status')!.time
    expect(await rowOf(project, 2)).toMatchObject({ status: 'blocked', reason: '要你定用哪个库', since: declaredAt })
    await say(stuck, '用 redis')
    expect(await rowOf(project, 2)).toMatchObject({ status: 'idle' })

    await say(finisher, '!tool thread_done {"summary":"拆成三个文件。测试都过了。"}')
    expect(await rowOf(project, 3)).toMatchObject({ status: 'completed', summary: '拆成三个文件。测试都过了。' })

    expect((await threads.commands.setStatus({ threadId: stuck.id, state: 'completed', summary: '用户说好了' })).thread).toMatchObject({ id: stuck.id, status: 'completed', summary: '用户说好了' })
    expect((await stuck.records()).at(-1)).toMatchObject({ type: 'ext/threads/status', data: { state: 'completed', summary: '用户说好了', by: 'user' } })
    expect((await threads.commands.setStatus({ threadId: stuck.id, state: 'reopened' })).thread).toMatchObject({ status: 'idle' })
    expect(await rowOf(project, 2)).toMatchObject({ status: 'idle' })
    expect(await rowOf(project, 1)).toMatchObject({ status: 'idle' })

    await expect(threads.commands.setStatus({ threadId: project.id, state: 'completed' })).rejects.toMatchObject({ code: 'NOT_A_THREAD' })
    await expect(threads.queries.board({ sessionId: bystander.id })).rejects.toMatchObject({ code: 'NOT_A_PROJECT' })
    await expect(threads.queries.board({ sessionId: 'ghost' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })

  it('看板块只在 project 会话:一行一个线程、completed 只留最近 3 条、blocked 带按桶的时长;同样的输入同样的字节;没有线程没有块;线程与别的会话没有块', async () => {
    const project = await newProject()
    const chat = await backend.sessions.create()
    await board(project)
    expect(threadsBlock(project)).toBeUndefined()
    const runner = await newThread(project, '跑着')
    const stuck = await newThread(project, '卡住')
    const done = await Promise.all(['一', '二', '三', '四'].map((title) => newThread(project, title)))
    await say(stuck, '!tool thread_blocked {"reason":"要你定用哪个库"}')
    for (const [index, thread] of done.entries()) {
      await threads.commands.setStatus({ threadId: thread.id, state: 'completed', summary: `第 ${index + 1} 个做完了。细节略。` })
      clock.advance(60_000)
    }
    await board(project)
    expect(threadsBlock(project)).toBe('T1 跑着 — idle\nT2 卡住 — blocked < 5 min: 要你定用哪个库\nT4 二 — completed < 5 min (summary: 第 2 个做完了。)\nT5 三 — completed < 5 min (summary: 第 3 个做完了。)\nT6 四 — completed < 5 min (summary: 第 4 个做完了。)')
    expect(threadsBlock(runner)).toBeUndefined()
    expect(threadsBlock(chat)).toBeUndefined()

    clock.advance(15 * 60_000)
    await say(project, '看看')
    const first = lastReminder()
    expect(first).toBe('<system-reminder>\nthreads: T1 跑着 — idle\nT2 卡住 — blocked 15 min: 要你定用哪个库\nT4 二 — completed 15 min (summary: 第 2 个做完了。)\nT5 三 — completed 15 min (summary: 第 3 个做完了。)\nT6 四 — completed 15 min (summary: 第 4 个做完了。)\n</system-reminder>')
    clock.advance(30_000)
    await say(project, '再看看')
    expect(lastReminder()).toBe(first)
    clock.advance(60 * 60_000)
    await say(project, '一小时后')
    expect(lastReminder()).toContain('T2 卡住 — blocked 1 h: 要你定用哪个库')
  })

  it('信号:进 blocked 发一次、不重复;叫醒关着不往项目发话', async () => {
    const project = await newProject()
    const thread = await newThread(project, '修登录')
    await say(thread, '!tool thread_blocked {"reason":"要你定用哪个库"}')
    await backend.sessions.rename(thread.id, '修登录超时', 'user')
    await board(project)
    const mine = signals.filter((signal) => signal.threadId === thread.id)
    expect(mine.filter((signal) => signal.status === 'blocked')).toEqual([{ projectId: project.id, threadId: thread.id, status: 'blocked', reason: '要你定用哪个库' }])
    expect(mine[0]?.status).toBe('idle')
    expect(mine.at(-1)?.status).toBe('blocked')
    expect(userMessages(await project.records())).toEqual([])
  })

  it('叫醒开着:线程进 blocked 往项目发一条 source ext:threads 的话;项目正在跑时并入当前轮、不另开轮', async () => {
    await backend.settings.patch('threads', { wakeLeadOnBlocked: true })
    const project = await newProject()
    const thread = await newThread(project, '修登录')
    await project.send({ text: '!hang' })
    await say(thread, '!tool thread_blocked {"reason":"要你定用哪个库"}')
    await board(project)
    const records = await project.records()
    expect(userMessages(records).map((m) => [m.content, m.source])).toEqual([['!hang', 'user'], ['线程 T1(修登录)卡住:要你定用哪个库', 'ext:threads']])
    expect(records.filter((record) => record.type === 'run/start')).toHaveLength(1)
    expect(await backend.sessions.status(project.id)).toMatchObject({ running: true })
    project.abort('user')
    await project.idle()
  })

  it('thread_read 读线程最近几轮:第一行是看板那一行,下面是线程原文(每轮「[时间] 消息 id」起头);thread_send 按短号发、线程开新的一轮', async () => {
    const project = await newProject()
    const thread = await newThread(project, '读我')
    const first = (await thread.send({ text: '第一句' })).messageId
    await thread.idle()
    const second = (await thread.send({ text: '第二句' })).messageId
    await thread.idle()
    await say(project, '!tool thread_read {"thread":"T1","lastTurns":1}')
    expect((await toolResults(project)).map((r) => [r.ok, r.result.text])).toEqual([[true, [
      'T1 读我 — idle',
      '',
      `T1 读我(会话 ${thread.id})共 2 轮,这里是第 2 轮:`,
      '',
      `${readBlock(thread, second, '第二句')}\n助手: echo(2): 第二句`,
    ].join('\n')]])
    fake.script([{ toolCalls: [{ id: 'call-read-all', name: 'thread_read', args: { thread: thread.id } }] }, { parts: [{ kind: 'text', text: '读完' }] }])
    await say(project, '全读')
    expect((await toolResults(project)).at(-1)?.result.text).toBe([
      'T1 读我 — idle',
      '',
      `T1 读我(会话 ${thread.id})共 2 轮,这里是第 1–2 轮:`,
      '',
      `${readBlock(thread, first, '第一句')}\n助手: echo(1): 第一句\n\n${readBlock(thread, second, '第二句')}\n助手: echo(2): 第二句`,
    ].join('\n'))
    fake.script([{ toolCalls: [{ id: 'call-send', name: 'thread_send', args: { thread: 't1', text: '补一句' } }] }])
    await say(project, '发')
    expect((await toolResults(project)).at(-1)).toMatchObject({ ok: true, result: { text: '已发给 T1 读我,它开始新的一轮。' } })
    await (await backend.sessions.open(thread.id)).idle()
    expect(userMessages(await thread.records()).at(-1)).toMatchObject({ content: '补一句', source: 'ext:threads' })
  })
  it('thread_read 超长也不碰 runner 的 32KB 封顶:状态一行在最前,按轮截到约 24KB,末尾说从哪条消息起用 thread_read {thread, fromMessageId} 接着读,照那一句读得到后面;单独一轮就超长时截这一轮并说明', async () => {
    const project = await newProject()
    const thread = await newThread(project, '长')
    const ids: string[] = []
    for (let n = 1; n <= 3; n++) {
      ids.push((await thread.send({ text: `${n}${'x'.repeat(10_000)}` })).messageId)
      await thread.idle()
    }
    await say(project, '!tool thread_read {"thread":"T1"}')
    const result = (await project.records()).filter((record) => record.type === 'toolCall/result').at(-1)!.data as { ok: boolean; result: { text: string; fullBytes?: number } }
    expect(result.ok).toBe(true)
    expect(result.result.fullBytes).toBeUndefined()
    const lines = result.result.text.split('\n')
    expect(lines[0]).toBe('T1 长 — idle')
    expect(lines[2]).toBe(`T1 长(会话 ${thread.id})共 3 轮,这里是第 1 轮:`)
    expect(Buffer.byteLength(result.result.text, 'utf8')).toBeLessThanOrEqual(24 * 1024 + 512)
    expect(lines.at(-1)).toBe(`[到这里约 24KB,后面的没给;从消息 ${ids[1]} 起用 thread_read 继续:thread_read {"thread":"T1","fromMessageId":"${ids[1]}"}]`)

    fake.script([{ toolCalls: [{ id: 'call-read-on', name: 'thread_read', args: { thread: 'T1', fromMessageId: ids[1], lastTurns: 1 } }] }, { parts: [{ kind: 'text', text: '接着读完' }] }])
    await say(project, '接着读')
    const resumed = (await toolResults(project)).at(-1)!
    expect(resumed.result.text.split('\n')[2]).toBe(`T1 长(会话 ${thread.id})共 3 轮,这里是第 2 轮:`)
    expect(resumed.result.text).toContain(`用户: 2${'x'.repeat(10_000)}`)
    fake.script([{ toolCalls: [{ id: 'call-read-missing', name: 'thread_read', args: { thread: 'T1', fromMessageId: 'nope' } }] }, { parts: [{ kind: 'text', text: '没有' }] }])
    await say(project, '读一条不存在的')
    expect((await toolResults(project)).at(-1)).toMatchObject({ ok: false })

    await say(thread, 'y'.repeat(30_000))
    fake.script([{ toolCalls: [{ id: 'call-read-one', name: 'thread_read', args: { thread: 'T1', lastTurns: 1 } }] }, { parts: [{ kind: 'text', text: '读完' }] }])
    await say(project, '读最后一轮')
    const single = (await toolResults(project)).at(-1)!
    expect(single.ok).toBe(true)
    expect(Buffer.byteLength(single.result.text, 'utf8')).toBeLessThanOrEqual(24 * 1024 + 512)
    expect(single.result.text.split('\n')[2]).toBe(`T1 长(会话 ${thread.id})共 4 轮,这里是第 4 轮:`)
    expect(single.result.text).toMatch(/\n\[这一轮共 \d+ 字节,太长,只给了前 24KB\]$/)
  })

  it('thread_read 的写法:多行的话照原样分行、附件只写名字、每次工具调用一行加结果的前 200 字;只读线程的根分支,开出去的分支里的话读不到', async () => {
    const project = await newProject()
    const thread = await newThread(project, '读法')
    await fs.writeFile(path.join(workdir, 'a.txt'), 'A')
    await fs.writeFile(path.join(workdir, 'notes.md'), '# 笔记')
    fake.script([{ toolCalls: [{ id: 'read-a', name: 'read', args: { path: 'a.txt' } }] }, { parts: [{ kind: 'text', text: '读完了\n第二行' }] }])
    const { messageId: fork } = await thread.send({ text: '看看 a.txt\n第二句', attachments: [{ path: path.join(workdir, 'notes.md') }] })
    await thread.idle()
    const assistant = thread.fold().messages.find((m) => m.role === 'assistant' && m.userMessageId === fork)
    const toolPart = assistant?.role === 'assistant' ? assistant.parts.find((part) => part.kind === 'tool') : undefined
    const readText = toolPart?.kind === 'tool' && toolPart.result !== undefined && 'text' in toolPart.result && typeof toolPart.result.text === 'string' ? toolPart.result.text : ''
    const branchId = (await thread.branch({ fromMessageId: fork })).branchId
    await thread.send({ text: '分支 西瓜', branchId })
    await thread.idle()
    await say(project, '!tool thread_read {"thread":"T1","lastTurns":20}')
    expect((await toolResults(project)).map((r) => [r.ok, r.result.text])).toEqual([[true, [
      'T1 读法 — idle',
      '',
      `T1 读法(会话 ${thread.id})共 1 轮,这里是第 1 轮:`,
      '',
      [`${readBlock(thread, fork, '看看 a.txt')}`, '第二句', '[附件 notes.md]', '[调用 read {"path":"a.txt"}]', `[结果] ${readText.replace(/\s+/g, ' ').trim()}`, '助手: 读完了', '第二行'].join('\n'),
    ].join('\n')]])
  })

  it('thread_open 建好线程但第一句没发出去:工具结果写明 T1 已建、用 thread_send 补,不再开一个;线程留着', async () => {
    turnProbe.rejectThreads = true
    const project = await newProject()
    await say(project, '!tool thread_open {"title":"修登录","instructions":"去修"}')
    const children = await backend.sessions.children(project.id)
    expect(children).toHaveLength(1)
    expect(await toolResults(project)).toEqual([expect.objectContaining({
      ok: false,
      result: { text: `工具执行失败:线程 T1 已建(会话 id ${children[0].id}),指令没发出去:这一轮被 turn-probe 拒发:探针拒了这一轮;用 thread_send 把指令补发给 T1,不要再开一个线程` },
    })])
    expect((await project.records()).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'completed' } })
  })

  it('会写会话的工具声明 session_write:不弹卡;同一批里发给同一个线程的两条 thread_send 串行(前一条发完后一条才发),发给别的线程的不等它', async () => {
    const project = await newProject()
    const t1 = await newThread(project, '一')
    const t2 = await newThread(project, '二')
    let release = (): void => {}
    turnProbe.holds.set('甲', new Promise<void>((resolve) => { release = resolve }))
    fake.script([{ toolCalls: [
      { id: 'send-1', name: 'thread_send', args: { thread: 'T1', text: '甲' } },
      { id: 'send-2', name: 'thread_send', args: { thread: 'T1', text: '乙' } },
      { id: 'send-3', name: 'thread_send', args: { thread: 'T2', text: '丙' } },
    ] }])
    await project.send({ text: '派活' })
    try {
      await waitFor(async () => (await userTexts(t2)).includes('丙'))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(await userTexts(t1)).toEqual(['甲'])
    } finally {
      release()
    }
    await project.idle()
    await Promise.all([t1.idle(), t2.idle()])
    expect(await userTexts(t1)).toEqual(['甲', '乙'])
    expect((await toolResults(project)).map((r) => r.ok)).toEqual([true, true, true])
    expect((await project.records()).filter((record) => record.type === 'permission/asked')).toEqual([])
  })

  it('同一批里一条 thread_send 写短号 T1、一条写 T1 的会话 id:两条认成同一个线程,照样串行', async () => {
    const project = await newProject()
    const t1 = await newThread(project, '一')
    const t2 = await newThread(project, '二')
    let release = (): void => {}
    turnProbe.holds.set('甲', new Promise<void>((resolve) => { release = resolve }))
    fake.script([{ toolCalls: [
      { id: 'send-1', name: 'thread_send', args: { thread: 'T1', text: '甲' } },
      { id: 'send-2', name: 'thread_send', args: { thread: t1.id, text: '乙' } },
      { id: 'send-3', name: 'thread_send', args: { thread: 'T2', text: '丙' } },
    ] }])
    await project.send({ text: '派活' })
    try {
      await waitFor(async () => (await userTexts(t2)).includes('丙'))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(await userTexts(t1)).toEqual(['甲'])
    } finally {
      release()
    }
    await project.idle()
    await Promise.all([t1.idle(), t2.idle()])
    expect(await userTexts(t1)).toEqual(['甲', '乙'])
    expect((await toolResults(project)).map((r) => r.ok)).toEqual([true, true, true])
  })

  it('看板变了只让那个项目的内存重算:线程跑一轮,项目收到 task.changed,无关的 chat 会话收不到', async () => {
    const project = await newProject()
    const chat = await backend.sessions.create()
    const thread = await newThread(project, '跑一轮')
    await board(project)
    chat.task()
    const changed: string[] = []
    backend.signals.on('task.changed', (payload) => { changed.push((payload as { id: string }).id) })
    await say(thread, '干活')
    await board(project)
    await waitFor(async () => changed.includes(project.id))
    expect(changed).not.toContain(chat.id)
  })
  it('thread_done / thread_blocked 在自己的工具调用里往线程的来源会话推一条 status 通知(from 是线程自己),另给线程所属的项目推一条同样的(来源就是项目时只推一份):thread_open 开的线程来源是项目那一轮的来源(这里就是项目自己);用户直接建的线程没有来源,只推项目;来源是别的会话 C 时 C 与项目各收一条', async () => {
    const lead = await newProject('做完的项目')
    await say(lead, '!tool thread_open {"title":"修登录","instructions":"!tool thread_done {\\"summary\\":\\"改好了。测试都过。\\"}"}')
    const blockedLead = await newProject('卡住的项目')
    await say(blockedLead, '!tool thread_open {"title":"选库","instructions":"!tool thread_blocked {\\"reason\\":\\"要你定用哪个库\\"}"}')
    const statusOf = (session: Session) => session.fold().notices.filter((notice) => notice.kind === 'status')
    await waitFor(async () => statusOf(lead).length === 1 && statusOf(blockedLead).length === 1)
    const [doneThread] = await backend.sessions.children(lead.id)
    const [stuckThread] = await backend.sessions.children(blockedLead.id)
    expect((await backend.sessions.fold(doneThread.id)).meta.origin?.sessionId).toBe(lead.id)
    expect(statusOf(lead)).toEqual([expect.objectContaining({ text: 'T1 已完成:改好了。', from: expect.objectContaining({ sessionId: doneThread.id, by: 'ext:threads', title: '修登录' }) })])
    expect(statusOf(blockedLead)).toEqual([expect.objectContaining({ text: 'T1 卡住:要你定用哪个库', from: expect.objectContaining({ sessionId: stuckThread.id, by: 'ext:threads', title: '选库' }) })])
    expect(statusOf(lead)[0].from.runId).toBe((await backend.sessions.fold(doneThread.id)).messages.find((m) => m.role === 'assistant')?.id)

    const direct = await newThread(lead, '直接建的')
    await say(direct, '!tool thread_done {"summary":"也做完了。"}')
    expect((await backend.sessions.fold(direct.id)).meta.origin).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(statusOf(lead).map((notice) => [notice.from.sessionId, notice.text])).toEqual([[doneThread.id, 'T1 已完成:改好了。'], [direct.id, 'T2 已完成:也做完了。']])

    const channel = await backend.sessions.create({ title: '微信 C' })
    const relayed = await backend.sessions.create({ parentSessionId: lead.id, title: '从 C 来的', origin: { sessionId: channel.id, messageId: 'c-1' } })
    await say(relayed, '!tool thread_blocked {"reason":"要 C 拍板"}')
    await waitFor(async () => statusOf(channel).length === 1 && statusOf(lead).length === 3)
    expect(statusOf(channel)).toEqual([expect.objectContaining({ text: 'T3 卡住:要 C 拍板', from: expect.objectContaining({ sessionId: relayed.id, by: 'ext:threads', title: '从 C 来的' }) })])
    expect(statusOf(lead).at(-1)).toEqual(expect.objectContaining({ text: 'T3 卡住:要 C 拍板', from: statusOf(channel)[0].from }))
  }, 20_000)

  it('thread_send:线程正在跑别处来的一轮时这句排队,答话如实说「已排队,等它手上这一轮结束后处理」;那一轮结束后它单独起一轮', async () => {
    const project = await newProject()
    const thread = await newThread(project, '慢的')
    const gate = { release: () => {} }
    turnProbe.holds.set('慢慢来', new Promise<void>((resolve) => { gate.release = resolve }))
    void thread.send({ text: '慢慢来' })
    await waitFor(async () => (await userTexts(thread)).includes('慢慢来'))
    await say(project, '!tool thread_send {"thread":"T1","text":"补一句"}')
    expect((await toolResults(project)).map((r) => [r.ok, r.result.text])).toEqual([[true, '已发给 T1 慢的;已排队,等它手上这一轮结束后处理。']])
    gate.release()
    await waitFor(async () => (await thread.records()).filter((r) => r.type === 'run/end').length === 2)
    expect(userMessages(await thread.records()).map((m) => [m.content, m.queuedFor !== undefined])).toEqual([['慢慢来', false], ['补一句', true]])
  })

  it('读账本失败是真错误:board 与 setStatus 答 INTERNAL 带原因,不改写成 SESSION_NOT_FOUND', async () => {
    const project = await newProject()
    const thread = await newThread(project, '坏账本')
    await backend.dispose()
    for (const id of [project.id, thread.id]) {
      const file = path.join(root, 'store', 'sessions', id, 'ledger.jsonl')
      const lines = (await fs.readFile(file, 'utf8')).split('\n').filter((line) => line.length > 0)
      await fs.writeFile(file, `${[...lines, lines.at(-1)].join('\n')}\n`)
    }
    await assemble()
    await expect(threads.queries.board({ sessionId: project.id })).rejects.toMatchObject({ code: 'INTERNAL', message: expect.stringContaining('seq 不连续') })
    await expect(threads.commands.setStatus({ threadId: thread.id, state: 'completed' })).rejects.toMatchObject({ code: 'INTERNAL', message: expect.stringContaining('seq 不连续') })
  })
})
