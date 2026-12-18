import { promises as fs } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionTask } from '@onething/contract/stages'
import type { TaskRow } from '@onething/contract/task'
import { CALL_FINISH_GATHER_MS } from '@onething/backend-next/process'
import { CALL_LOG_FLUSH_MS } from '@onething/backend-next/toolkit'
import { workspaceExtension } from '../../extensions/workspace/workspace-extension.js'
import { buildWorld, type World } from './session-world.js'

type Session = Awaited<ReturnType<World['sessions']['create']>>

let world: World
afterEach(async () => { await world.dispose() })

const blockOf = (environment: SessionTask): string | undefined => {
  const block = environment.memory.turn.find((item) => item.key === 'background')
  return block === undefined ? undefined : String(block.text)
}

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 1000 && !(await condition()); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(await condition()).toBe(true)
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function codingSession(): Promise<Session> {
  const session = await world.sessions.create({ workdir: world.workdir })
  await session.configure({ set: { yolo: true } })
  return session
}

async function detach(session: Session, command: string, callId = 'b1', text = '后台跑'): Promise<string> {
  world.fake.script([{ toolCalls: [{ id: callId, name: 'bash', args: { command, wait: 0 } }] }, { parts: [{ kind: 'text', text: '起好了' }] }])
  await session.send({ text })
  expect((await session.idle())?.outcome).toBe('completed')
  return lastResult(session)
}

async function lastResult(session: Session): Promise<string> {
  const result = (await session.records()).filter((r) => r.type === 'toolCall/result').at(-1)?.data as { result: { text: string } }
  return result.result.text
}

async function userMessages(session: Session): Promise<{ source: string; content: string }[]> {
  return (await session.records()).filter((r) => r.type === 'message/user').map((r) => r.data as { source: string; content: string })
}

async function finishGathering(session: Session, number: number): Promise<void> {
  await waitFor(() => world.calls.find(session.id, number)?.state === 'ended')
  world.clock.advance(CALL_FINISH_GATHER_MS)
}

describe('调用转到后台、结束时叫醒会话(task-model §2.5、§4.1、§4.3)', () => {
  it('wait: 0 马上拿号;结束后叫醒会话,只发一次请求;叫醒消息 source 是 task、写着号与收场话;read #1 读得到输出;环境块跟着变', async () => {
    world = await buildWorld({ extensions: [workspaceExtension] })
    const session = await codingSession()
    const command = "printf 'ready\\n'; sleep 0.5; exit 3"
    expect(await detach(session, command)).toMatch(/^还在跑,已 0 秒,记为 #1/)
    expect(blockOf(session.task())).toBe(`#1 bash "${command}" running < 1 min`)
    const requestsBefore = world.fake.requests.length
    world.fake.script([{ parts: [{ kind: 'text', text: '看到了,退出码 3' }] }])
    await finishGathering(session, 1)
    await waitFor(async () => (await userMessages(session)).length === 2)
    await session.idle()
    expect(world.fake.requests.length - requestsBefore).toBe(1)
    expect((await userMessages(session)).at(-1)).toEqual(expect.objectContaining({ source: 'task', content: `[#1 ${command} 结束了:exit 3;输出用 read #1 读]` }))
    expect(blockOf(session.task())).toBe(`#1 bash "${command}" ended (exit 3)`)
    const file = world.calls.find(session.id, 1)?.outputFile ?? ''
    expect(await fs.readFile(file, 'utf8')).toBe('ready\n')
    world.fake.script([{ toolCalls: [{ id: 'r1', name: 'read', args: { path: '#1' } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '读一下' })
    await session.idle()
    expect(await lastResult(session)).toContain('ready')
  })

  it('从别处来的活(微信那种)叫醒后照旧回那里:叫醒消息与新的一轮都带起这次调用的那一轮的来源', async () => {
    world = await buildWorld()
    const session = await codingSession()
    const origin = { sessionId: 'wechat-inbox', messageId: 'w1' }
    world.fake.script([{ toolCalls: [{ id: 'b1', name: 'bash', args: { command: 'sleep 0.2', wait: 0 } }] }, { parts: [{ kind: 'text', text: '起好了' }] }])
    await session.send({ text: '微信里说的', source: 'ext:wechat', origin })
    await session.idle()
    world.fake.script([{ parts: [{ kind: 'text', text: '跑完了' }] }])
    await finishGathering(session, 1)
    await waitFor(async () => (await session.records()).filter((r) => r.type === 'run/start').length === 2)
    await session.idle()
    const records = await session.records()
    expect(records.filter((r) => r.type === 'message/user').at(-1)?.data).toMatchObject({ source: 'task', origin })
    expect(records.filter((r) => r.type === 'run/start').at(-1)?.data).toMatchObject({ origin })
  })

  it('同一时刻结束的几条合成一条叫醒消息', async () => {
    world = await buildWorld()
    const session = await codingSession()
    world.fake.script([
      { toolCalls: [{ id: 'a', name: 'bash', args: { command: 'sleep 0.3', wait: 0 } }, { id: 'b', name: 'bash', args: { command: 'sleep 0.3', wait: 0 } }] },
      { parts: [{ kind: 'text', text: '起好了' }] },
    ])
    await session.send({ text: '跑两条' })
    await session.idle()
    world.fake.script([{ parts: [{ kind: 'text', text: '都完了' }] }])
    await waitFor(() => world.calls.list(session.id).every((call) => call.state === 'ended'))
    world.clock.advance(CALL_FINISH_GATHER_MS)
    await waitFor(async () => (await userMessages(session)).length === 2)
    await session.idle()
    expect((await userMessages(session)).at(-1)?.content).toBe('[#1 sleep 0.3 结束了:exit 0;输出用 read #1 读]\n[#2 sleep 0.3 结束了:exit 0;输出用 read #2 读]')
  })

  it('模型用 stop 停掉的不叫醒', async () => {
    world = await buildWorld()
    const session = await codingSession()
    await detach(session, 'sleep 30')
    world.fake.script([{ toolCalls: [{ id: 's1', name: 'stop', args: { id: '#1' } }] }, { parts: [{ kind: 'text', text: '停了' }] }])
    await session.send({ text: '停掉' })
    await session.idle()
    expect(await lastResult(session)).toBe('#1 已停')
    world.clock.advance(CALL_FINISH_GATHER_MS)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect((await userMessages(session)).map((m) => m.source)).toEqual(['user', 'user'])
    expect(world.calls.find(session.id, 1)?.end?.outcome).toBe('stopped')
  })

  it('按停止:转到后台的照跑;它结束时只写进会话、不开轮,直到用户再说话', async () => {
    world = await buildWorld()
    const session = await codingSession()
    world.fake.script([{ toolCalls: [{ id: 'b1', name: 'bash', args: { command: 'sleep 0.4', wait: 0 } }] }, { parts: [{ kind: 'text', text: '想……' }], hangUntilAbort: true }])
    await session.send({ text: '跑' })
    await waitFor(() => world.calls.find(session.id, 1) !== null)
    await waitFor(() => world.fake.requests.length === 2)
    expect(session.abort('user')).toBe(true)
    expect((await session.idle())?.outcome).toBe('aborted')
    expect(world.calls.find(session.id, 1)?.state).toBe('running')
    const requests = world.fake.requests.length
    await finishGathering(session, 1)
    await waitFor(async () => (await userMessages(session)).length === 2)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(world.fake.requests.length).toBe(requests)
    expect((await userMessages(session)).at(-1)?.source).toBe('task')
    world.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '接着' })
    await session.idle()
    expect(world.fake.requests.length).toBe(requests + 1)
  })

  it('按停止时模型还没读到的插话马上开新的一轮;已经读到的不重跑', async () => {
    world = await buildWorld()
    const session = await codingSession()
    world.fake.script([{ parts: [{ kind: 'text', text: '想……' }], hangUntilAbort: true }, { parts: [{ kind: 'text', text: '收到插话' }] }])
    await session.send({ text: '第一句' })
    await waitFor(() => world.fake.requests.length === 1)
    expect((await session.send({ text: '插一句' })).steered).toBe(true)
    session.abort('user')
    await waitFor(() => world.fake.requests.length === 2)
    await session.idle()
    const runs = (await session.records()).filter((r) => r.type === 'run/end').map((r) => (r.data as { outcome: string }).outcome)
    expect(runs).toEqual(['aborted', 'completed'])
    world.fake.script([{ parts: [{ kind: 'text', text: '想……' }], hangUntilAbort: true }])
    await session.send({ text: '再来' })
    await waitFor(() => world.fake.requests.length === 3)
    session.abort('user')
    await session.idle()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(world.fake.requests.length).toBe(3)
  })

  it('会话删除时整组杀掉、登记表清空、输出目录删掉;别的会话的照跑;后端退出时全部杀掉', async () => {
    world = await buildWorld()
    const doomed = await codingSession()
    const other = await codingSession()
    await detach(doomed, 'echo $$; sleep 30')
    await detach(other, 'echo $$; sleep 30')
    const pidOf = async (session: Session): Promise<number> => {
      const file = world.calls.find(session.id, 1)?.outputFile ?? ''
      await waitFor(async () => { world.clock.advance(CALL_LOG_FLUSH_MS); return /\d+\n/.test(await fs.readFile(file, 'utf8').catch(() => '')) })
      return Number((await fs.readFile(file, 'utf8')).trim())
    }
    const gone = await pidOf(doomed)
    const kept = await pidOf(other)
    const doomedFile = world.calls.find(doomed.id, 1)?.outputFile ?? ''
    await doomed.appendMeta({ type: 'session/deleted', data: {} })
    await waitFor(() => !alive(gone) && world.calls.list(doomed.id).length === 0)
    await waitFor(() => fs.access(doomedFile).then(() => false, () => true))
    expect(alive(kept)).toBe(true)
    await world.dispose()
    expect(alive(kept)).toBe(false)
    world = await buildWorld()
  })

  it('进程表:调用一行一个(父是会话,output 是输出文件);task stop 停一条、再停答 stopped false;会话不经进程表停;task clear 清掉结束了的', async () => {
    world = await buildWorld({ http: true })
    const session = await codingSession()
    const address = world.address!
    const call = async (name: string, body: unknown): Promise<{ status: number; json: unknown }> => {
      const response = await fetch(`${address.baseUrl}/api/task/${name}`, { method: 'POST', headers: { authorization: `Bearer ${address.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return { status: response.status, json: await response.json() }
    }
    await detach(session, 'sleep 30', 'b1')
    const rows = ((await call('list', { parentId: session.id })).json as { items: TaskRow[] }).items
    expect(rows).toMatchObject([{ id: `${session.id}#1`, program: 'call', label: 'sleep 30', state: 'running', output: world.calls.find(session.id, 1)?.outputFile }])
    expect((await call('stop', { id: `${session.id}#1` })).json).toMatchObject({ stopped: true, row: { state: 'ended', end: { outcome: 'stopped' } } })
    expect((await call('stop', { id: `${session.id}#1` })).json).toMatchObject({ stopped: false })
    expect(await call('stop', { id: session.id })).toMatchObject({ status: 400, json: { error: { code: 'TASK_NOT_STOPPABLE' } } })
    expect(await call('stop', { id: 'nobody#3' })).toMatchObject({ status: 400, json: { error: { code: 'TASK_NOT_FOUND' } } })
    expect((await call('clear', { parentId: session.id })).json).toEqual({ removed: 1 })
    expect(((await call('list', { parentId: session.id })).json as { items: TaskRow[] }).items).toEqual([])
  })
})
