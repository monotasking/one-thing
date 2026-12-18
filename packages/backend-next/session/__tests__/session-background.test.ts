import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BackgroundCommand } from '@onething/contract/background'
import type { SessionTask } from '@onething/contract/stages'
import type { BackgroundExit } from '@onething/backend-next/process'
import { workspaceExtension } from '../../extensions/workspace/workspace-extension.js'
import { TASK_CHANGED_SIGNAL } from '../session-commands.js'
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

async function startInBackground(session: Session, command: string, callId = 'b1'): Promise<{ pid: number; outputFile: string }> {
  world.fake.script([{ toolCalls: [{ id: callId, name: 'bash', args: { command, background: true } }] }, { parts: [{ kind: 'text', text: '起好了' }] }])
  await session.send({ text: '后台跑' })
  expect((await session.idle())?.outcome).toBe('completed')
  const result = (await session.records()).filter((r) => r.type === 'toolCall/result').at(-1)?.data as { result: { text: string } }
  const match = /进程号 (\d+),输出写在 ([^;]+);/.exec(result.result.text)
  return { pid: Number(match?.[1]), outputFile: String(match?.[2]) }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('后台命令进环境、跟着会话与后端的生命周期(bash.md §5–§6)', () => {
  it('§7.6 环境块 background 列出它:在跑多久按分钟算、时钟走了就跟着变;它退出后内存重算(发 task.changed),块里写退出码;下一轮的环境块里就是这一行;没有后台命令不出这一块', async () => {
    world = await buildWorld({ extensions: [workspaceExtension] })
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { yolo: true } })
    expect(blockOf(session.task())).toBeUndefined()
    const command = "printf 'ready\\n'; sleep 1.5; exit 3"
    const { pid, outputFile } = await startInBackground(session, command)
    expect(outputFile).toBe(path.join(world.root, 'store', 'sessions', session.id, 'outputs', `bg-1-${world.clock.now().toString(36)}.log`))
    expect(blockOf(session.task())).toBe(`#1 "${command}" running < 1 min, pid ${pid}, output ${outputFile}`)
    world.clock.advance(3 * 60_000)
    expect(blockOf(session.task())).toBe(`#1 "${command}" running 3 min, pid ${pid}, output ${outputFile}`)
    const changed: SessionTask[] = []
    world.signals.on<{ id: string }>(TASK_CHANGED_SIGNAL, (signal) => { if (signal.id === session.id) changed.push(session.task()) })
    await waitFor(() => world.background.list(session.id)[0]?.status === 'exited')
    await waitFor(() => changed.some((environment) => blockOf(environment)?.includes('exited') === true))
    const exitedLine = `#1 "${command}" exited (exit 3), pid ${pid}, output ${outputFile}`
    expect(blockOf(session.task())).toBe(exitedLine)
    expect(await fs.readFile(outputFile, 'utf8')).toBe('ready\n')
    world.fake.script([{ parts: [{ kind: 'text', text: '看到了' }] }])
    await session.send({ text: '还在跑吗' })
    await session.idle()
    const reminder = (world.fake.requests.at(-1)!.messages.filter((m) => m.role === 'system').at(-1)!.content[0] as { text: string }).text
    expect(reminder).toContain(`background: ${exitedLine}`)
  })

  it('环境块最多列最近 10 个(编号升序),命令里的换行压成空格、超过 80 字截断', async () => {
    world = await buildWorld({ extensions: [workspaceExtension] })
    const session = await world.sessions.create({ workdir: world.workdir })
    for (let i = 1; i <= 11; i++) {
      let resolve: (exit: BackgroundExit) => void = () => {}
      const exited = new Promise<BackgroundExit>((done) => { resolve = done })
      const command = i === 11 ? `echo ${'x'.repeat(100)}\necho done` : `cmd ${i}`
      world.background.start({ sessionId: session.id, number: i, command, pid: 1000 + i, openLog: (n) => ({ file: `/tmp/bg-${n}.log`, remove: () => Promise.resolve() }), exited, kill: () => { resolve({ exitCode: null, signal: 'SIGKILL' }) } })
    }
    const lines = String(blockOf(session.task())).split('\n')
    expect(lines).toHaveLength(10)
    expect(lines[0]).toBe('#2 "cmd 2" running < 1 min, pid 1002, output /tmp/bg-2.log')
    expect(lines[9]).toBe(`#11 "echo ${'x'.repeat(74)}…" running < 1 min, pid 1011, output /tmp/bg-11.log`)
    expect(await world.background.stop(session.id, 11)).toMatchObject({ stopped: true })
  })

  it('§7.7 会话删除时:它的后台命令整组杀掉,登记表里没了,它的临时目录整个删掉;别的会话的照跑', async () => {
    world = await buildWorld()
    const doomed = await world.sessions.create({ workdir: world.workdir })
    const other = await world.sessions.create({ workdir: world.workdir })
    await doomed.configure({ set: { yolo: true } })
    await other.configure({ set: { yolo: true } })
    const gone = await startInBackground(doomed, 'sleep 30 & sleep 30')
    const kept = await startInBackground(other, 'sleep 30')
    await doomed.appendMeta({ type: 'session/deleted', data: {} })
    await waitFor(() => !alive(gone.pid) && world.background.list(doomed.id).length === 0)
    await waitFor(() => fs.access(path.dirname(gone.outputFile)).then(() => false, () => true))
    expect(alive(kept.pid)).toBe(true)
    expect(world.background.list(other.id)).toMatchObject([{ status: 'running', pid: kept.pid }])
  })

  it('§7.7 会话只是关掉:后台命令照跑;后端退出时全部整组杀掉', async () => {
    world = await buildWorld()
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { yolo: true } })
    const { pid } = await startInBackground(session, 'sleep 30')
    await session.close()
    expect(alive(pid)).toBe(true)
    await world.dispose()
    expect(alive(pid)).toBe(false)
  })

  it('§7.7 契约:list 按会话列、stop 停一个(再停答 stopped false,没有的编号 BACKGROUND_NOT_FOUND)、clear 停掉在跑的并删掉全部条目与输出文件', async () => {
    world = await buildWorld({ http: true })
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { yolo: true } })
    const address = world.address!
    const call = async (name: string, body: unknown): Promise<{ status: number; json: unknown }> => {
      const response = await fetch(`${address.baseUrl}/api/background/${name}`, { method: 'POST', headers: { authorization: `Bearer ${address.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return { status: response.status, json: await response.json() }
    }
    const first = await startInBackground(session, 'sleep 30', 'b1')
    const second = await startInBackground(session, "printf 'done\\n'", 'b2')
    const third = await startInBackground(session, 'sleep 30', 'b3')
    await waitFor(() => world.background.list(session.id)[1]?.status === 'exited')
    const listed = await call('list', { sessionId: session.id })
    expect((listed.json as { items: BackgroundCommand[] }).items.map((row) => [row.number, row.status, row.pid])).toEqual([[1, 'running', first.pid], [2, 'exited', second.pid], [3, 'running', third.pid]])
    expect((await call('list', {})).json).toEqual(listed.json)
    expect((await call('list', { sessionId: 'nobody' })).json).toEqual({ items: [] })
    const stopped = await call('stop', { sessionId: session.id, number: 1 })
    expect(stopped.json).toMatchObject({ stopped: true, command: { number: 1, status: 'exited', signal: 'SIGKILL' } })
    expect(alive(first.pid)).toBe(false)
    expect((await call('stop', { sessionId: session.id, number: 1 })).json).toMatchObject({ stopped: false })
    expect(await call('stop', { sessionId: session.id, number: 9 })).toMatchObject({ status: 400, json: { error: { code: 'BACKGROUND_NOT_FOUND' } } })
    expect((await call('clear', { sessionId: session.id })).json).toEqual({ stopped: 1, removed: 3 })
    expect(alive(third.pid)).toBe(false)
    expect((await call('list', { sessionId: session.id })).json).toEqual({ items: [] })
    for (const file of [first.outputFile, second.outputFile, third.outputFile]) await expect(fs.access(file)).rejects.toThrow()
  })
})
