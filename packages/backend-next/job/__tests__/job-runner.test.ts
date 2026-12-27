import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import type { JobState } from '@onething/contract/job-fold'
import type { SealedJobRecord, Workflow } from '@onething/contract/job-records'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import { defineExtension, Tool, type ExtensionDefinition, type InboxSource, type ToolContext } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

const ext = (id: string, activate: ExtensionDefinition['activate']): ExtensionDefinition =>
  defineExtension({ manifest: { id, name: id, version: '0', description: id }, activate })

class Gate {
  runs = 0
  private readonly waiters = new Set<() => void>()

  open(): void {
    for (const release of this.waiters) release()
    this.waiters.clear()
  }

  wait(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const release = (): void => { resolve() }
      this.waiters.add(release)
      signal.addEventListener('abort', () => {
        this.waiters.delete(release)
        reject(new Error('aborted'))
      }, { once: true })
    })
  }
}

class GateTool extends Tool {
  readonly id = 'gate'
  readonly description = '等测试放行'
  readonly inputSchema = { type: 'object' }

  constructor(private readonly gate: Gate) {
    super()
  }

  parse(args: unknown): unknown {
    return args
  }

  async run(_args: unknown, ctx: ToolContext): Promise<ToolResultData> {
    this.gate.runs += 1
    await this.gate.wait(ctx.signal)
    return { text: '放行了' }
  }
}

const gateExtension = (gate: Gate): ExtensionDefinition => ext('gate-stub', (api) => { api.tools.register(new GateTool(gate)) })

const GATE_CALL = { toolCalls: [{ id: 'g1', name: 'gate', args: {} }] }

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

async function open(extensions: ExtensionDefinition[] = []): Promise<World> {
  world = await buildWorld({ extensions })
  return world
}

async function waitFor(condition: () => Promise<boolean> | boolean, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function jobOf(w: World, jobId: string): Promise<JobState> {
  return (await w.jobs.get(jobId)).job
}

async function recordsOf(w: World, jobId: string): Promise<SealedJobRecord[]> {
  return [...(await w.jobs.get(jobId, 200)).records]
}

async function waitStatus(w: World, jobId: string, status: JobState['status']): Promise<void> {
  await waitFor(async () => (await jobOf(w, jobId)).status === status)
}

function started(records: readonly SealedJobRecord[]): Array<Extract<SealedJobRecord, { readonly type: 'job/node-started' }>> {
  return records.filter((record): record is Extract<SealedJobRecord, { readonly type: 'job/node-started' }> => record.type === 'job/node-started')
}

function runEndOf(records: readonly SealedSessionRecord[], runId: string): Extract<SealedSessionRecord, { readonly type: 'run/end' }> | undefined {
  return records.find((record): record is Extract<SealedSessionRecord, { readonly type: 'run/end' }> => record.type === 'run/end' && record.data.runId === runId)
}

const types = (records: readonly SealedJobRecord[]): string[] => records.map((record) => record.type)

const oneRun = (sessionId: string, message = '你好'): Workflow => ({ id: 'one-run', start: 'ask', nodes: { ask: { kind: 'run', session: { id: sessionId }, message, next: null } } })

describe('run 节点', () => {
  it('在现有会话里跑一轮:Job 账本 created → node-started(预铸 runId)→ node-ended(completed,输出是最后一条助手文字)→ ended(completed);会话里那条用户消息的来源是 job:<id>,run/start 的 runId 与 Job 记的相同', async () => {
    const w = await open()
    const session = await w.sessions.create({ title: '聊天' })
    const job = await w.jobs.commands.start(oneRun(session.id), undefined, { by: 'user', spaceId: 'default' })
    expect(job).toMatchObject({ status: 'running', workflowId: 'one-run', by: 'user', currentNodeId: null })
    await waitStatus(w, job.id, 'completed')
    const records = await recordsOf(w, job.id)
    expect(types(records)).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/node-ended', 'job/ended'])
    expect(records[0]).toMatchObject({ seq: 1, data: { ledger: 'job', version: 1, id: job.id } })
    expect(records[1].data).toMatchObject({ workflowId: 'one-run', sessionId: session.id, by: 'user', workflow: oneRun(session.id) })
    const [node] = started(records)
    expect(node.data).toEqual({ nodeId: 'ask', kind: 'run', runId: expect.stringMatching(/^[0-9a-f-]{36}$/), sessionId: session.id })
    expect(records[3].data).toEqual({ nodeId: 'ask', outcome: 'completed', output: 'echo(1): 你好' })
    expect(records[4].data).toEqual({ outcome: 'completed' })
    const ledger = await session.records()
    expect(ledger.find((record) => record.type === 'message/user')?.data).toMatchObject({ content: '你好', source: `job:${job.id}` })
    expect(ledger.find((record) => record.type === 'run/start')?.data).toMatchObject({ runId: node.data.runId })
    expect((await jobOf(w, job.id)).outputs).toEqual({ ask: 'echo(1): 你好' })
  })

  it('Job 的 run 节点跑着时用户在同一会话发话:转成插话(steered,runId 是 Job 那一轮的),Job 的节点照常收场', async () => {
    const gate = new Gate()
    const w = await open([gateExtension(gate)])
    w.fake.script([GATE_CALL, { parts: [{ kind: 'text', text: '插话也看到了' }] }])
    const session = await w.sessions.create({ workdir: w.workdir })
    const job = await w.jobs.commands.start(oneRun(session.id, '去跑 gate'), undefined, { by: 'user', spaceId: 'default' })
    await waitFor(() => gate.runs === 1)
    const runId = started(await recordsOf(w, job.id))[0].data.runId
    const steer = await session.send({ text: '顺便看看这个' })
    expect(steer).toMatchObject({ steered: true, runId })
    gate.open()
    await waitStatus(w, job.id, 'completed')
    expect((await recordsOf(w, job.id)).find((record) => record.type === 'job/node-ended')?.data).toEqual({ nodeId: 'ask', outcome: 'completed', output: '插话也看到了' })
    const users = (await session.records()).filter((record) => record.type === 'message/user').map((record) => record.data.source)
    expect(users).toEqual([`job:${job.id}`, 'user'])
  })

  it('会话正忙(用户那一轮占着槽)时 Job 不并进去:等那一轮收场再开自己的一轮,两轮的 runId 不同', async () => {
    const gate = new Gate()
    const w = await open([gateExtension(gate)])
    w.fake.script([GATE_CALL, { parts: [{ kind: 'text', text: '用户那轮完了' }] }])
    const session = await w.sessions.create({ workdir: w.workdir })
    const mine = await session.send({ text: '先跑 gate' })
    await waitFor(() => gate.runs === 1)
    const job = await w.jobs.commands.start(oneRun(session.id, 'Job 的话'), undefined, { by: 'user', spaceId: 'default' })
    await waitFor(async () => started(await recordsOf(w, job.id)).length === 1)
    expect((await session.records()).filter((record) => record.type === 'message/user')).toHaveLength(1)
    gate.open()
    await waitStatus(w, job.id, 'completed')
    const ledger = await session.records()
    const starts = ledger.filter((record) => record.type === 'run/start').map((record) => record.data.runId)
    expect(starts).toEqual([mine.runId, started(await recordsOf(w, job.id))[0].data.runId])
    expect(ledger.filter((record) => record.type === 'message/user').map((record) => record.data.source)).toEqual(['user', `job:${job.id}`])
  })

  it('run 节点 session.create:先建会话(kind / 标题照写),node-started.sessionId 记下它', async () => {
    const w = await open()
    const job = await w.jobs.commands.start({ id: 'fresh', start: 'go', nodes: { go: { kind: 'run', session: { create: { kind: 'chat', title: 'Job 开的' } }, message: '开张', next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'completed')
    const sessionId = started(await recordsOf(w, job.id))[0].data.sessionId
    expect(sessionId).toEqual(expect.any(String))
    const folded = await w.sessions.fold(sessionId!)
    expect(folded.meta).toMatchObject({ kind: 'chat', title: 'Job 开的' })
    expect((await jobOf(w, job.id)).sessions).toEqual({ go: sessionId })
  })
})

describe('call 节点', () => {
  it('辅助请求的 purpose 是 job:<id>/<节点>、system 与渲染后的 prompt 照发,输出是文字;{{nodes.a.output}} 替换进下一节点的 message', async () => {
    const purposes: string[] = []
    const w = await open([ext('purpose-watch', (api) => { api.stages.observe('request.after', (data) => { purposes.push(data.purpose) }) })])
    const session = await w.sessions.create()
    const job = await w.jobs.commands.start({
      id: 'call-then-run',
      start: 'a',
      nodes: {
        a: { kind: 'call', system: '你是翻译', prompt: '译:{{input.text}}', next: 'b' },
        b: { kind: 'run', session: { id: session.id }, message: '收到 {{nodes.a.output}}', next: null },
      },
    }, { text: 'hello' }, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'completed')
    const [call] = w.fake.requests
    expect(call.system).toBe('你是翻译')
    expect(call.tools).toEqual([])
    expect(call.messages).toEqual([{ id: `${job.id}/a`, role: 'user', content: [{ kind: 'text', text: '译:hello' }] }])
    expect(purposes[0]).toBe(`job:${job.id}/a`)
    const records = await recordsOf(w, job.id)
    expect(started(records).map((record) => [record.data.nodeId, record.data.kind, record.data.runId === null])).toEqual([['a', 'call', true], ['b', 'run', false]])
    expect((await jobOf(w, job.id)).outputs).toEqual({ a: 'echo(1): 译:hello', b: 'echo(1): 收到 echo(1): 译:hello' })
    expect((await session.records()).find((record) => record.type === 'message/user')?.data).toMatchObject({ content: '收到 echo(1): 译:hello' })
  })

  it('辅助请求失败:node-ended failed 带原因,Job ended failed', async () => {
    const w = await open()
    w.fake.script([{ fail: { name: 'ProviderHttpError', message: '503 忙' } }])
    const job = await w.jobs.commands.start({ id: 'broken', start: 'a', nodes: { a: { kind: 'call', prompt: 'x', next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'failed')
    const records = await recordsOf(w, job.id)
    expect(records.find((record) => record.type === 'job/node-ended')?.data).toEqual({ nodeId: 'a', outcome: 'failed', reason: '503 忙' })
    expect(records.at(-1)?.data).toEqual({ outcome: 'failed', reason: '节点 a 失败:503 忙' })
  })
})

describe('wait 节点', () => {
  const sources: { current: InboxSource | null } = { current: null }
  const timerStub = ext('timer-stub', (api) => { sources.current = api.inbox.registerSource() })
  const fired = (payload: unknown) => sources.current!.receive('fired', payload)
  const waitThenRun = (sessionId: string): Workflow => ({
    id: 'on-tick',
    start: 'tick',
    nodes: {
      tick: { kind: 'wait', on: { kind: 'inbox', source: 'ext:timer-stub', eventKind: 'fired' }, next: 'report' },
      report: { kind: 'run', session: { id: sessionId }, message: '到点了 {{nodes.tick.output}}', next: null },
    },
  })

  it('等收件:Job 起之前的旧事件与别的种类不算;来一条匹配的 → woke { inboxSeq } → 节点输出是载荷 → 下一节点跑', async () => {
    const w = await open([timerStub])
    const old = await fired({ n: 0 })
    const session = await w.sessions.create()
    const job = await w.jobs.commands.start(waitThenRun(session.id), undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'waiting')
    const waiting = (await recordsOf(w, job.id)).find((record) => record.type === 'job/waiting')
    expect(waiting?.data).toEqual({ nodeId: 'tick', on: { kind: 'inbox', source: 'ext:timer-stub', eventKind: 'fired' }, afterSeq: old.seq })
    expect(await jobOf(w, job.id)).toMatchObject({ status: 'waiting', currentNodeId: 'tick', inboxCursor: old.seq })
    await sources.current!.receive('other', { n: 9 })
    await w.inbox.receive('ext:elsewhere', 'fired', { n: 8 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((await jobOf(w, job.id)).status).toBe('waiting')
    const event = await fired({ n: 1 })
    await waitStatus(w, job.id, 'completed')
    const records = await recordsOf(w, job.id)
    expect(types(records)).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/waiting', 'job/woke', 'job/node-ended', 'job/node-started', 'job/node-ended', 'job/ended'])
    expect(records.find((record) => record.type === 'job/woke')?.data).toEqual({ nodeId: 'tick', inboxSeq: event.seq })
    expect((await jobOf(w, job.id)).outputs.tick).toEqual({ n: 1 })
    expect((await session.records()).find((record) => record.type === 'message/user')?.data).toMatchObject({ content: '到点了 {"n":1}' })
  })

  it('重启后仍在等的 Job 重新挂监听,再来一条照常醒;停机前就落进收件账本、还没被 Job 认领的事件重启时补认', async () => {
    let w = await open([timerStub])
    const session = await w.sessions.create()
    const first = await w.jobs.commands.start(waitThenRun(session.id), undefined, { by: 'user', spaceId: 'default' })
    const second = await w.jobs.commands.start(waitThenRun(session.id), undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, first.id, 'waiting')
    await waitStatus(w, second.id, 'waiting')
    w = world = await w.reopen()
    expect((await jobOf(w, first.id)).status).toBe('waiting')
    const event = await fired({ n: 2 })
    await waitStatus(w, first.id, 'completed')
    expect((await recordsOf(w, first.id)).find((record) => record.type === 'job/woke')?.data).toEqual({ nodeId: 'tick', inboxSeq: event.seq })
    await waitStatus(w, second.id, 'completed')

    const third = await w.jobs.commands.start(waitThenRun(session.id), undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, third.id, 'waiting')
    await w.jobs.dispose()
    const late = await w.inbox.receive('ext:timer-stub', 'fired', { n: 3 })
    w = world = await w.reopen()
    await waitStatus(w, third.id, 'completed')
    expect((await recordsOf(w, third.id)).find((record) => record.type === 'job/woke')?.data).toEqual({ nodeId: 'tick', inboxSeq: late.seq })
  })

  it('两个 Job 等同一条事件:都醒(缺省广播),各记各的 woke', async () => {
    const w = await open([timerStub])
    const on = { kind: 'inbox', source: 'ext:timer-stub', eventKind: 'fired' } as const
    const a = await w.jobs.commands.start({ id: 'a', start: 'w', nodes: { w: { kind: 'wait', on, next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    const b = await w.jobs.commands.start({ id: 'b', start: 'w', nodes: { w: { kind: 'wait', on, next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, a.id, 'waiting')
    await waitStatus(w, b.id, 'waiting')
    const event = await fired({ n: 1 })
    await waitStatus(w, a.id, 'completed')
    await waitStatus(w, b.id, 'completed')
    for (const job of [a, b]) expect((await recordsOf(w, job.id)).find((record) => record.type === 'job/woke')?.data).toEqual({ nodeId: 'w', inboxSeq: event.seq })
  })

  it('等某会话账本的某类记录(线程状态 ext/<id>/status):起之前已有的那条不算,之后追加的一条 → 醒,节点输出是那条记录的 data', async () => {
    const writer: { append: ((sessionId: string, data: unknown) => Promise<number>) | null } = { append: null }
    const w = await open([ext('threads-stub', (api) => { writer.append = (sessionId, data) => api.ledger.append(sessionId, { type: 'ext/threads-stub/status', data }) })])
    const thread = await w.sessions.create()
    await writer.append!(thread.id, { state: 'blocked' })
    const job = await w.jobs.commands.start({ id: 'after-thread', start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'ledger', sessionId: thread.id, recordType: 'ext/threads-stub/status' }, next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'waiting')
    await thread.send({ text: '别的记录不算' })
    await thread.idle()
    expect((await jobOf(w, job.id)).status).toBe('waiting')
    await writer.append!(thread.id, { state: 'completed', summary: '做完了' })
    await waitStatus(w, job.id, 'completed')
    const records = await recordsOf(w, job.id)
    expect(records.find((record) => record.type === 'job/woke')?.data).toEqual({ nodeId: 'w', inboxSeq: null })
    expect((await jobOf(w, job.id)).outputs.w).toEqual({ state: 'completed', summary: '做完了' })
  })

  it('等人确认:没确认一直 waiting;job.confirm 记 woke { inboxSeq: null },note 是节点输出;不在等确认时 confirm 答 JOB_NOT_WAITING_CONFIRM', async () => {
    const w = await open()
    const job = await w.jobs.commands.start({ id: 'ask-human', start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'waiting')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((await jobOf(w, job.id)).status).toBe('waiting')
    const confirmed = await w.jobs.commands.confirm(job.id, '可以')
    expect(confirmed.waiting).toBeNull()
    await waitStatus(w, job.id, 'completed')
    const records = await recordsOf(w, job.id)
    expect(records.find((record) => record.type === 'job/woke')?.data).toEqual({ nodeId: 'w', inboxSeq: null })
    expect((await jobOf(w, job.id)).outputs.w).toBe('可以')
    await expect(w.jobs.commands.confirm(job.id, undefined)).rejects.toMatchObject({ code: 'JOB_NOT_WAITING_CONFIRM' })
  })

  it('翻译 → 确认 → 审校(call → wait confirm → run 新建 chat 会话):确认前停在 waiting,确认后跑完;账本序列与各节点输出', async () => {
    const w = await open()
    const job = await w.jobs.commands.start({
      id: 'translate-review',
      title: '翻译后审校',
      start: 'translate',
      nodes: {
        translate: { kind: 'call', prompt: '把这段译成英文:{{input.text}}', next: 'confirm' },
        confirm: { kind: 'wait', on: { kind: 'confirm' }, next: 'review' },
        review: { kind: 'run', session: { create: { kind: 'chat' } }, message: '审一下:{{nodes.translate.output}}', next: null },
      },
    }, { text: '你好' }, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'waiting')
    expect(await jobOf(w, job.id)).toMatchObject({ currentNodeId: 'confirm', outputs: { translate: 'echo(1): 把这段译成英文:你好' } })
    await w.jobs.commands.confirm(job.id, '译得行')
    await waitStatus(w, job.id, 'completed')
    const records = await recordsOf(w, job.id)
    expect(types(records)).toEqual([
      'ledger/opened', 'job/created',
      'job/node-started', 'job/node-ended',
      'job/node-started', 'job/waiting', 'job/woke', 'job/node-ended',
      'job/node-started', 'job/node-ended',
      'job/ended',
    ])
    expect(started(records).map((record) => [record.data.nodeId, record.data.kind])).toEqual([['translate', 'call'], ['confirm', 'wait'], ['review', 'run']])
    const state = await jobOf(w, job.id)
    expect(state.outputs).toEqual({ translate: 'echo(1): 把这段译成英文:你好', confirm: '译得行', review: 'echo(1): 审一下:echo(1): 把这段译成英文:你好' })
    expect((await w.sessions.fold(state.sessions.review)).meta).toMatchObject({ kind: 'chat' })
  })
})

describe('pause / resume / cancel', () => {
  const twoConfirms: Workflow = { id: 'two', start: 'c1', nodes: { c1: { kind: 'wait', on: { kind: 'confirm' }, next: 'c2' }, c2: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }

  it('pause 只在节点之间生效:等着的节点照样醒,但不开下一个节点;resume 接着走;非法的暂停与恢复各答错误码', async () => {
    const w = await open()
    const job = await w.jobs.commands.start(twoConfirms, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'waiting')
    await expect(w.jobs.commands.resume(job.id, 'user')).rejects.toMatchObject({ code: 'JOB_NOT_RESUMABLE' })
    expect((await w.jobs.commands.pause(job.id, 'user')).status).toBe('paused')
    await expect(w.jobs.commands.pause(job.id, 'user')).rejects.toMatchObject({ code: 'JOB_NOT_PAUSABLE' })
    await w.jobs.commands.confirm(job.id, undefined)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((await jobOf(w, job.id)).status).toBe('paused')
    expect(started(await recordsOf(w, job.id)).map((record) => record.data.nodeId)).toEqual(['c1'])
    await w.jobs.commands.resume(job.id, 'user')
    await waitStatus(w, job.id, 'waiting')
    expect((await jobOf(w, job.id)).currentNodeId).toBe('c2')
    await w.jobs.commands.confirm(job.id, undefined)
    await waitStatus(w, job.id, 'completed')
    expect(types(await recordsOf(w, job.id))).toEqual([
      'ledger/opened', 'job/created', 'job/node-started', 'job/waiting', 'job/paused', 'job/woke', 'job/node-ended',
      'job/resumed', 'job/node-started', 'job/waiting', 'job/woke', 'job/node-ended', 'job/ended',
    ])
    await expect(w.jobs.commands.pause(job.id, 'user')).rejects.toMatchObject({ code: 'JOB_NOT_PAUSABLE' })
    await expect(w.jobs.commands.cancel(job.id, 'user')).rejects.toMatchObject({ code: 'JOB_NOT_CANCELLABLE' })
    await expect(w.jobs.commands.pause('ghost', 'user')).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    await expect(w.jobs.get('../../etc')).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
  })

  it('cancel 正在跑的 run 节点:先记 node-ended(cancelled)再记 Job ended(cancelled),会话那一轮以 system 中止(run/end aborted)且不再改 Job,之后不再开节点', async () => {
    const gate = new Gate()
    const w = await open([gateExtension(gate)])
    w.fake.script([GATE_CALL])
    const session = await w.sessions.create({ workdir: w.workdir })
    const job = await w.jobs.commands.start({ ...oneRun(session.id, '跑 gate'), nodes: { ask: { kind: 'run', session: { id: session.id }, message: '跑 gate', next: 'after' }, after: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitFor(() => gate.runs === 1)
    const runId = started(await recordsOf(w, job.id))[0].data.runId!
    const cancelled = await w.jobs.commands.cancel(job.id, 'user')
    expect(cancelled).toMatchObject({ status: 'cancelled', endedReason: '被 user 取消', currentNodeId: null, startedNode: null, lastEnded: { nodeId: 'ask', outcome: 'cancelled', reason: '被 user 取消' } })
    await session.idle()
    expect(runEndOf(await session.records(), runId)?.data).toMatchObject({ outcome: 'aborted', by: 'system' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const records = await recordsOf(w, job.id)
    expect(types(records)).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/node-ended', 'job/ended'])
    expect(records.at(-2)?.data).toEqual({ nodeId: 'ask', outcome: 'cancelled', reason: '被 user 取消' })
    expect(records.at(-1)?.data).toEqual({ outcome: 'cancelled', reason: '被 user 取消' })
    expect((await jobOf(w, job.id)).status).toBe('cancelled')
  })

  it('cancel 在等的节点同样先记 node-ended(cancelled);取消记到一半就断电(node-ended 落了、job/ended 没落):重开后补记 job/ended cancelled,不开下一个节点', async () => {
    let w = await open()
    const job = await w.jobs.commands.start(twoConfirms, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'waiting')
    await w.jobs.commands.cancel(job.id, 'user')
    const full = await recordsOf(w, job.id)
    expect(types(full).slice(-3)).toEqual(['job/waiting', 'job/node-ended', 'job/ended'])
    expect(full.at(-2)?.data).toEqual({ nodeId: 'c1', outcome: 'cancelled', reason: '被 user 取消' })
    const file = path.join(w.root, 'store', 'jobs', job.id, 'ledger.jsonl')
    const lines = (await fs.readFile(file, 'utf8')).split('\n').filter((line) => line.length > 0)
    await fs.writeFile(file, `${lines.slice(0, -1).join('\n')}\n`)
    w = world = await w.reopen()
    await waitStatus(w, job.id, 'cancelled')
    const recovered = await recordsOf(w, job.id)
    expect(types(recovered).slice(full.length - 2)).toEqual(['job/node-ended', 'job/ended'])
    expect(recovered.at(-1)?.data).toEqual({ outcome: 'cancelled', reason: '被 user 取消' })
    expect(started(recovered).map((record) => record.data.nodeId)).toEqual(['c1'])
  })
})

describe('崩溃恢复', () => {
  it('run 节点跑着时进程被强杀(账本停在那一刻):重开后 Job 是 interrupted、node-ended interrupted,会话那一轮 run/end 是 Interrupted,工具只跑了一次;resume 才从这个节点重来,新 runId、会话沿用', async () => {
    const gate = new Gate()
    let w = await open([gateExtension(gate)])
    w.fake.script([GATE_CALL])
    const session = await w.sessions.create({ workdir: w.workdir })
    const job = await w.jobs.commands.start(oneRun(session.id, '跑 gate'), undefined, { by: 'user', spaceId: 'default' })
    await waitFor(() => gate.runs === 1)
    const firstRunId = started(await recordsOf(w, job.id))[0].data.runId!
    w = world = await w.crash()
    expect(await jobOf(w, job.id)).toMatchObject({ status: 'interrupted', currentNodeId: 'ask', startedNode: null })
    const afterCrash = await recordsOf(w, job.id)
    expect(types(afterCrash)).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/node-ended'])
    expect(afterCrash.at(-1)?.data).toEqual({ nodeId: 'ask', outcome: 'interrupted', reason: '后端重启时这个节点没有收场' })
    const ledger = await w.sessions.readLedger(session.id)
    expect(runEndOf(ledger, firstRunId)?.data).toEqual({ runId: firstRunId, outcome: 'failed', error: { name: 'Interrupted', message: '后端重启时这一轮没有收场' } })
    expect(ledger.filter((record) => record.type === 'toolCall/call')).toHaveLength(1)
    expect(gate.runs).toBe(1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(started(await recordsOf(w, job.id))).toHaveLength(1)

    w = world = await w.reopen()
    expect((await jobOf(w, job.id)).status).toBe('interrupted')
    expect(await recordsOf(w, job.id)).toHaveLength(afterCrash.length)

    await w.jobs.commands.resume(job.id, 'user')
    await waitStatus(w, job.id, 'completed')
    const nodes = started(await recordsOf(w, job.id))
    expect(nodes).toHaveLength(2)
    expect(nodes[1].data).toMatchObject({ nodeId: 'ask', kind: 'run', sessionId: session.id })
    expect(nodes[1].data.runId).not.toBe(firstRunId)
    expect(gate.runs).toBe(1)
    expect(types(await recordsOf(w, job.id)).slice(afterCrash.length)).toEqual(['job/resumed', 'job/node-started', 'job/node-ended', 'job/ended'])
  })

  it('run 节点跑着时正常关后端(那一轮以 system 中止):重开后同样记 interrupted,不重跑', async () => {
    const gate = new Gate()
    let w = await open([gateExtension(gate)])
    w.fake.script([GATE_CALL])
    const session = await w.sessions.create({ workdir: w.workdir })
    const job = await w.jobs.commands.start(oneRun(session.id, '跑 gate'), undefined, { by: 'user', spaceId: 'default' })
    await waitFor(() => gate.runs === 1)
    const runId = started(await recordsOf(w, job.id))[0].data.runId!
    w = world = await w.reopen()
    expect((await jobOf(w, job.id)).status).toBe('interrupted')
    expect(runEndOf(await w.sessions.readLedger(session.id), runId)?.data).toMatchObject({ outcome: 'aborted', by: 'system' })
    expect(gate.runs).toBe(1)
  })

  it('等节点重启后照等;call 节点跑到一半重启记 interrupted', async () => {
    let w = await open()
    w.fake.script([{ parts: [{ kind: 'text', text: '想……' }], hangUntilAbort: true }])
    const job = await w.jobs.commands.start({ id: 'slow-call', start: 'a', nodes: { a: { kind: 'call', prompt: 'x', next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitFor(async () => started(await recordsOf(w, job.id)).length === 1)
    w = world = await w.reopen()
    expect(await jobOf(w, job.id)).toMatchObject({ status: 'interrupted', currentNodeId: 'a' })
  })
})

describe('fanout 节点', () => {
  const GATE_DIRECTIVE = '!tool gate {"q":"{{input.q}}"}'
  const compareFlow = (sessionId: string, runs: Extract<Workflow['nodes'][string], { readonly kind: 'fanout' }>['runs'], next: string | null = null): Workflow => ({
    id: 'compare',
    start: 'compare',
    nodes: {
      compare: { kind: 'fanout', session: { id: sessionId }, from: 'latest', runs, next },
      ...(next === null ? {} : { [next]: { kind: 'call', prompt: '评:{{nodes.compare.output}}', next: null } as const }),
    },
  })
  const twoModels = [
    { message: GATE_DIRECTIVE, override: { modelId: 'fake-1' }, title: '甲' },
    { message: GATE_DIRECTIVE, override: { modelId: 'fake-counted' }, title: '乙' },
  ]

  async function sessionWithOneTurn(w: World): Promise<{ id: string; latest: string }> {
    const session = await w.sessions.create({ workdir: w.workdir })
    await session.send({ text: '先聊一句' })
    await session.idle()
    return { id: session.id, latest: session.fold().messages[1].id }
  }

  function fanoutStarted(records: readonly SealedJobRecord[]): { runIds: readonly string[]; branchIds: readonly string[] } {
    const data = started(records).find((record) => record.data.kind === 'fanout')?.data
    return { runIds: data?.runIds ?? [], branchIds: data?.branchIds ?? [] }
  }

  it('在根分支最后一条消息处开两条分支、两个模型并行各跑一轮:node-started 记 runIds 与 branchIds(runId 为 null),两条都卡在工具里时 runningBranches 两条;输出按 runs 顺序 [{ branchId, providerId, modelId, text }],下一节点的 {{nodes.compare.output}} 拿得到;根分支一条没多', async () => {
    const gate = new Gate()
    const w = await open([gateExtension(gate)])
    const session = await sessionWithOneTurn(w)
    const job = await w.jobs.commands.start(compareFlow(session.id, twoModels, 'judge'), { q: '天气' }, { by: 'user', spaceId: 'default' })
    await waitFor(() => gate.runs === 2)
    const { runIds, branchIds } = fanoutStarted(await recordsOf(w, job.id))
    expect(started(await recordsOf(w, job.id))[0].data).toEqual({ nodeId: 'compare', kind: 'fanout', runId: null, sessionId: session.id, runIds, branchIds })
    expect(runIds).toHaveLength(2)
    expect((await w.sessions.status(session.id)).runningBranches).toEqual(branchIds)
    expect((await jobOf(w, job.id)).startedNode).toMatchObject({ nodeId: 'compare', kind: 'fanout', runIds, branchIds })
    gate.open()
    await waitStatus(w, job.id, 'completed')

    const text = 'echo(2): !tool gate {"q":"天气"}'
    const output = [
      { branchId: branchIds[0], providerId: 'fake', modelId: 'fake-1', text },
      { branchId: branchIds[1], providerId: 'fake', modelId: 'fake-counted', text },
    ]
    const records = await recordsOf(w, job.id)
    expect(types(records)).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/node-ended', 'job/node-started', 'job/node-ended', 'job/ended'])
    expect(records[1].data).toMatchObject({ sessionId: session.id })
    expect(records[3].data).toEqual({ nodeId: 'compare', outcome: 'completed', output })
    expect((await jobOf(w, job.id)).outputs.judge).toBe(`echo(1): 评:${JSON.stringify(output)}`)

    const folded = await w.sessions.fold(session.id)
    expect(branchIds.map((id) => folded.branches[id])).toEqual([
      { id: branchIds[0], parentBranchId: ROOT_BRANCH_ID, fromMessageId: session.latest, title: '甲', aside: true },
      { id: branchIds[1], parentBranchId: ROOT_BRANCH_ID, fromMessageId: session.latest, title: '乙', aside: true },
    ])
    expect(folded.messages.filter((m) => m.branchId === ROOT_BRANCH_ID)).toHaveLength(2)
    const ledger = await w.sessions.readLedger(session.id)
    expect(runIds.map((runId) => ledger.find((r) => r.type === 'run/start' && r.data.runId === runId)?.data)).toEqual([
      expect.objectContaining({ branchId: branchIds[0], modelId: 'fake-1' }),
      expect.objectContaining({ branchId: branchIds[1], modelId: 'fake-counted' }),
    ])
    expect(ledger.flatMap((r) => (r.type === 'message/user' && r.data.source === `job:${job.id}` ? [r.data.branchId] : []))).toEqual(branchIds)
    expect(ledger.filter((r) => r.type === 'toolCall/call')).toHaveLength(2)
  })

  it('一条分支失败:等两条都收场,节点 failed 写明是哪条分支,Job failed,不开下一个节点', async () => {
    const w = await open()
    const session = await sessionWithOneTurn(w)
    const job = await w.jobs.commands.start(compareFlow(session.id, [{ message: '甲' }, { message: '乙', override: { providerId: 'ghost' } }], 'judge'), undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'failed')
    const records = await recordsOf(w, job.id)
    const { branchIds, runIds } = fanoutStarted(records)
    expect(types(records)).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/node-ended', 'job/ended'])
    expect(records[3].data).toMatchObject({ nodeId: 'compare', outcome: 'failed', reason: expect.stringContaining(`分支 ${branchIds[1]}(ghost/fake-1)失败:`) })
    const ledger = await w.sessions.readLedger(session.id)
    expect(runIds.map((runId) => runEndOf(ledger, runId)?.data.outcome)).toEqual(['completed', 'failed'])
  })

  it('发出去之前有一条分支被别人占了(SessionBusyError):节点当场 failed 带原因,已经开跑的另一条以 system 中止,别人那一轮不动', async () => {
    const w = await open()
    const session = await sessionWithOneTurn(w)
    const opened = await w.sessions.open(session.id)
    const intruder: { sent: Promise<unknown> | null } = { sent: null }
    const off = w.sessions.onAppended((info) => {
      if (info.sessionId === session.id && info.record.type === 'branch/created' && intruder.sent === null) intruder.sent = opened.send({ text: '!hang', source: 'job:other', branchId: info.record.data.branchId })
    })
    const job = await w.jobs.commands.start(compareFlow(session.id, [{ message: '甲' }, { message: '乙' }]), undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'failed')
    off()
    const records = await recordsOf(w, job.id)
    const { runIds, branchIds } = fanoutStarted(records)
    expect(records[3].data).toMatchObject({ nodeId: 'compare', outcome: 'failed', reason: expect.stringContaining(`分支 ${branchIds[0]} 正有一轮在跑`) })
    await opened.idle(branchIds[1])
    const ledger = await w.sessions.readLedger(session.id)
    expect(runEndOf(ledger, runIds[1])?.data).toMatchObject({ outcome: 'aborted', by: 'system' })
    expect(runEndOf(ledger, runIds[0])).toBeUndefined()
    expect(opened.status().runningBranches).toEqual([branchIds[0]])
    expect(opened.abort('user', branchIds[0])).toBe(true)
    await opened.idle()
  })

  it('from 给了分叉点:{ messageId } 从那条消息处开,{ messageId: null } 从会话开头开(分支的历史是空的);根分支一条没多', async () => {
    const w = await open()
    const session = await sessionWithOneTurn(w)
    const userMessage = (await w.sessions.fold(session.id)).messages[0].id
    const flowFrom = (from: { readonly messageId: string | null }): Workflow => ({ id: 'compare', start: 'compare', nodes: { compare: { kind: 'fanout', session: { id: session.id }, from, runs: [{ message: '甲' }, { message: '乙' }], next: null } } })
    const atUser = await w.jobs.commands.start(flowFrom({ messageId: userMessage }), undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, atUser.id, 'completed')
    const fromStart = await w.jobs.commands.start(flowFrom({ messageId: null }), undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, fromStart.id, 'completed')
    const folded = await w.sessions.fold(session.id)
    const atUserBranches = fanoutStarted(await recordsOf(w, atUser.id)).branchIds
    const fromStartBranches = fanoutStarted(await recordsOf(w, fromStart.id)).branchIds
    expect(atUserBranches.map((id) => folded.branches[id])).toEqual(atUserBranches.map((id) => ({ id, parentBranchId: ROOT_BRANCH_ID, fromMessageId: userMessage, aside: true })))
    expect(fromStartBranches.map((id) => folded.branches[id])).toEqual(fromStartBranches.map((id) => ({ id, parentBranchId: ROOT_BRANCH_ID, fromMessageId: null, aside: true })))
    expect((await jobOf(w, atUser.id)).outputs.compare).toEqual(atUserBranches.map((branchId, i) => expect.objectContaining({ branchId, text: `echo(2): ${['甲', '乙'][i]}` })))
    expect((await jobOf(w, fromStart.id)).outputs.compare).toEqual(fromStartBranches.map((branchId, i) => expect.objectContaining({ branchId, text: `echo(1): ${['甲', '乙'][i]}` })))
    expect(folded.messages.filter((m) => m.branchId === ROOT_BRANCH_ID)).toHaveLength(2)
  })

  it('当前对话还没有消息:node-started 后当场 failed,写明没处分叉,不开分支', async () => {
    const w = await open()
    const session = await w.sessions.create()
    const job = await w.jobs.commands.start(compareFlow(session.id, [{ message: '甲' }, { message: '乙' }]), undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, job.id, 'failed')
    const records = await recordsOf(w, job.id)
    expect(records[3].data).toEqual({ nodeId: 'compare', outcome: 'failed', reason: `会话 ${session.id} 的当前对话还没有消息,没处分叉` })
    expect(Object.keys(session.fold().branches)).toEqual([ROOT_BRANCH_ID])
  })

  it('两条分支都跑着时进程被强杀:重开后节点 interrupted、两轮各补 run/end Interrupted,工具各只跑一次,不重跑', async () => {
    const gate = new Gate()
    let w = await open([gateExtension(gate)])
    const session = await sessionWithOneTurn(w)
    const job = await w.jobs.commands.start(compareFlow(session.id, twoModels), { q: '天气' }, { by: 'user', spaceId: 'default' })
    await waitFor(() => gate.runs === 2)
    const { runIds } = fanoutStarted(await recordsOf(w, job.id))
    w = world = await w.crash()
    expect(await jobOf(w, job.id)).toMatchObject({ status: 'interrupted', currentNodeId: 'compare', startedNode: null })
    const afterCrash = await recordsOf(w, job.id)
    expect(types(afterCrash)).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/node-ended'])
    expect(afterCrash.at(-1)?.data).toEqual({ nodeId: 'compare', outcome: 'interrupted', reason: '后端重启时这个节点没有收场' })
    const ledger = await w.sessions.readLedger(session.id)
    expect(runIds.map((runId) => runEndOf(ledger, runId)?.data.error?.name)).toEqual(['Interrupted', 'Interrupted'])
    expect(ledger.filter((r) => r.type === 'toolCall/call')).toHaveLength(2)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(gate.runs).toBe(2)
    expect(started(await recordsOf(w, job.id))).toHaveLength(1)
  })

  it('cancel 跑着的 fanout:先记 node-ended cancelled 再记 Job ended cancelled,两条分支那两轮都以 system 中止', async () => {
    const gate = new Gate()
    const w = await open([gateExtension(gate)])
    const session = await sessionWithOneTurn(w)
    const job = await w.jobs.commands.start(compareFlow(session.id, twoModels, 'judge'), { q: '天气' }, { by: 'user', spaceId: 'default' })
    await waitFor(() => gate.runs === 2)
    const { runIds } = fanoutStarted(await recordsOf(w, job.id))
    expect(await w.jobs.commands.cancel(job.id, 'user')).toMatchObject({ status: 'cancelled', lastEnded: { nodeId: 'compare', outcome: 'cancelled' } })
    await (await w.sessions.open(session.id)).idle()
    const ledger = await w.sessions.readLedger(session.id)
    expect(runIds.map((runId) => runEndOf(ledger, runId)?.data)).toEqual(runIds.map((runId) => expect.objectContaining({ runId, outcome: 'aborted', by: 'system' })))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(types(await recordsOf(w, job.id))).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/node-ended', 'job/ended'])
  })
})

describe('收件账本归档与索引', () => {
  it('有 Job 结束时归档到「所有没结束的 Job 的收件游标」的最小值(且早于 30 天);没有没结束的就到最新', async () => {
    const sources: { current: InboxSource | null } = { current: null }
    const w = await open([ext('timer-stub', (api) => { sources.current = api.inbox.registerSource() })])
    await sources.current!.receive('fired', 1)
    await sources.current!.receive('fired', 2)
    const pinned = await w.jobs.commands.start({ id: 'pin', start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'inbox', eventKind: 'never' }, next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, pinned.id, 'waiting')
    const cursor = (await jobOf(w, pinned.id)).inboxCursor!
    await sources.current!.receive('fired', 3)
    w.clock.advance(31 * 24 * 60 * 60 * 1000)
    const short = await w.jobs.commands.start({ id: 'short', start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }, undefined, { by: 'user', spaceId: 'default' })
    await waitStatus(w, short.id, 'waiting')
    await w.jobs.commands.confirm(short.id, undefined)
    await waitStatus(w, short.id, 'completed')
    await waitFor(async () => (await w.inbox.read()).some((record) => record.type === 'event/archived'))
    const archived = (await w.inbox.read()).filter((record) => record.type === 'event/archived')
    expect(archived.map((record) => record.data)).toEqual([{ throughSeq: cursor, reason: 'all-waiters-passed' }])
    await w.jobs.commands.cancel(pinned.id, 'user')
    await waitFor(async () => (await w.inbox.read()).filter((record) => record.type === 'event/archived').length === 2)
    expect((await w.inbox.read()).filter((record) => record.type === 'event/received')).toEqual([])
  })

  it('job.list 与账本一致(按最近更新、按状态筛、游标分页);删掉 jobs-index.json 重启后照样重建出同样的列表', async () => {
    let w = await open()
    const ids: string[] = []
    for (const name of ['a', 'b', 'c']) {
      w.clock.advance(10)
      ids.push((await w.jobs.commands.start({ id: name, title: `标题 ${name}`, start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }, undefined, { by: 'user', spaceId: 'default' })).id)
      await waitFor(() => w.jobs.list().items.find((card) => card.id === ids.at(-1))?.status === 'waiting')
    }
    w.clock.advance(10)
    await w.jobs.commands.confirm(ids[0], undefined)
    await waitFor(() => w.jobs.list().items[0]?.status === 'completed')
    const listed = w.jobs.list()
    expect(listed.items.map((card) => [card.id, card.title, card.status, card.currentNodeId])).toEqual([
      [ids[0], '标题 a', 'completed', null], [ids[2], '标题 c', 'waiting', 'w'], [ids[1], '标题 b', 'waiting', 'w'],
    ])
    for (const card of listed.items) expect(card.updatedAt).toBe((await jobOf(w, card.id)).updatedAt)
    expect(w.jobs.list({ status: 'waiting' }).items.map((card) => card.id)).toEqual([ids[2], ids[1]])
    const page = w.jobs.list({ limit: 2 })
    expect(page.nextCursor).toBe(ids[2])
    expect(w.jobs.list({ cursor: page.nextCursor!, limit: 2 })).toEqual({ items: [listed.items[2]], nextCursor: null })
    w = world = await w.reopen()
    await fs.rm(path.join(w.root, 'store', 'jobs-index.json'))
    w = world = await w.reopen()
    expect(w.jobs.list()).toEqual(listed)
    expect(JSON.parse(await fs.readFile(path.join(w.root, 'store', 'jobs-index.json'), 'utf8')).rows[ids[0]]).toMatchObject({ status: 'completed', lastSeq: (await recordsOf(w, ids[0])).length })
  })
})

describe('start 的校验', () => {
  it('图不合法或写的会话不存在:WORKFLOW_INVALID 带 problems,不建账本', async () => {
    const w = await open()
    const error = await w.jobs.commands.start({ id: 'bad', start: 'x', nodes: { a: { kind: 'run', session: { id: 'ghost' }, message: 'm', next: 'a' } } }, undefined, { by: 'user', spaceId: 'default' }).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(ContractError)
    expect((error as ContractError).code).toBe('WORKFLOW_INVALID')
    expect((error as ContractError).details).toEqual({ problems: ['start 指向的节点 x 不存在', '有环:a → a', '节点 a 写的会话 ghost 不存在'] })
    expect(w.jobs.list().items).toEqual([])
  })

  it('图里写了别的空间的会话(run 的 session.id、新建会话的 parentSessionId、fanout 的 session.id、等账本的 sessionId):WORKFLOW_INVALID,每处写明节点、会话与它所在的空间,不建账本;同一张图在那个空间里起得来', async () => {
    const w = await open()
    await w.spaces.create({ id: 'work', name: '工作' })
    const office = await w.sessions.create({ spaceId: 'work' })
    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir, spaceId: 'work' })
    const crossing: Workflow = {
      id: 'crossing',
      start: 'ask',
      nodes: {
        ask: { kind: 'run', session: { id: office.id }, message: 'm', next: 'thread' },
        thread: { kind: 'run', session: { create: { kind: 'coding', parentSessionId: project.id } }, message: 'm', next: 'fork' },
        fork: { kind: 'fanout', session: { id: office.id }, runs: [{ message: 'a' }, { message: 'b' }], next: 'watch' },
        watch: { kind: 'wait', on: { kind: 'ledger', sessionId: office.id, recordType: 'ext/x/done' }, next: null },
      },
    }
    const error = await w.jobs.commands.start(crossing, undefined, { by: 'user', spaceId: 'default' }).catch((err: unknown) => err)
    expect(error).toMatchObject({ code: 'WORKFLOW_INVALID', details: { problems: [
      `节点 ask 写的会话 ${office.id} 在空间 work,Job 在空间 default`,
      `节点 thread 写的会话 ${project.id} 在空间 work,Job 在空间 default`,
      `节点 fork 写的会话 ${office.id} 在空间 work,Job 在空间 default`,
      `节点 watch 写的会话 ${office.id} 在空间 work,Job 在空间 default`,
    ] } })
    expect(w.jobs.list().items).toEqual([])
    const job = await w.jobs.commands.start({ ...crossing, start: 'watch' }, undefined, { by: 'user', spaceId: 'work' })
    expect(job.spaceId).toBe('work')
    await expect(w.jobs.commands.start({ id: 'orphan', start: 'a', nodes: { a: { kind: 'run', session: { create: { kind: 'coding', parentSessionId: 'ghost' } }, message: 'm', next: null } } }, undefined, { by: 'user', spaceId: 'default' }))
      .rejects.toMatchObject({ code: 'WORKFLOW_INVALID', details: { problems: ['节点 a 写的会话 ghost 不存在'] } })
  })
})

describe('start 的去重键', () => {
  const confirmFlow = (id: string): Workflow => ({ id, start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'confirm' }, next: null } } })

  it('同一发起者同一个 dedupeKey 再 start:不起新的、不校验新定义,答那个 Job(结束了也一样);并发两次也只起一个;别的发起者同一个键各起各的;键记在 job/created 里', async () => {
    let w = await open()
    const [a, b] = await Promise.all([
      w.jobs.commands.start(confirmFlow('first'), undefined, { by: 'user', spaceId: 'default', dedupeKey: 'k1' }),
      w.jobs.commands.start(confirmFlow('second'), undefined, { by: 'user', spaceId: 'default', dedupeKey: 'k1' }),
    ])
    expect(b.id).toBe(a.id)
    expect(w.jobs.list().items.map((card) => card.id)).toEqual([a.id])
    expect((await recordsOf(w, a.id)).find((record) => record.type === 'job/created')?.data).toMatchObject({ workflowId: 'first', dedupeKey: 'k1' })
    await waitStatus(w, a.id, 'waiting')
    await w.jobs.commands.confirm(a.id, undefined)
    await waitStatus(w, a.id, 'completed')
    const again = await w.jobs.commands.start({ id: 'broken', start: 'x', nodes: {} }, undefined, { by: 'user', spaceId: 'default', dedupeKey: 'k1' })
    expect([again.id, again.status, again.workflowId, again.dedupeKey]).toEqual([a.id, 'completed', 'first', 'k1'])
    const other = await w.jobs.commands.start(confirmFlow('other'), undefined, { by: 'ext:someone', spaceId: 'default', dedupeKey: 'k1' })
    const unkeyed = await w.jobs.commands.start(confirmFlow('first'), undefined, { by: 'user', spaceId: 'default' })
    expect(new Set([a.id, other.id, unkeyed.id]).size).toBe(3)
    w = world = await w.reopen()
    await fs.rm(path.join(w.root, 'store', 'jobs-index.json'))
    w = world = await w.reopen()
    expect((await w.jobs.commands.start(confirmFlow('first'), undefined, { by: 'user', spaceId: 'default', dedupeKey: 'k1' })).id).toBe(a.id)
    expect(w.jobs.list().items).toHaveLength(3)
  })
})
