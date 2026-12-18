import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineExtension } from '@onething/backend-next/extension'
import { Tool } from '@onething/backend-next/toolkit'
import type { Session } from '../session.js'
import { buildWorld, type World } from './session-world.js'

const MANUAL_LINES = 1_000
const manual = Array.from({ length: MANUAL_LINES }, (_, i) => `第 ${i + 1} 行 ${'字'.repeat(30)}`).join('\n')

class ManualTool extends Tool<Record<string, never>> {
  readonly id = 'manual'
  readonly description = '回一整本手册'
  readonly inputSchema = { type: 'object', properties: {} }
  readonly effects: readonly string[] = []
  parse(): Record<string, never> { return {} }
  run(): Promise<{ text: string }> { return Promise.resolve({ text: manual }) }
}

const manualExtension = defineExtension({ manifest: { id: 'manual', name: 'manual', version: '0', description: '登记 manual 工具' }, activate(api) { api.tools.register(new ManualTool()) } })

let world: World
let calls: number
beforeEach(async () => {
  world = await buildWorld({ extensions: [manualExtension] })
  calls = 0
})
afterEach(async () => { await world.dispose() })

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 1000 && !(await condition()); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(await condition()).toBe(true)
}

async function call(session: Session, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; text: string; read?: { handle: string; through: number } }> {
  calls += 1
  world.fake.script([{ toolCalls: [{ id: `c${calls}`, name, args }] }, { parts: [{ kind: 'text', text: `好${calls}` }] }])
  await session.send({ text: `调 ${name} ${calls}` })
  expect((await session.idle())?.outcome).toBe('completed')
  const records = await session.records()
  expect(records.filter((record) => record.type === 'permission/asked')).toEqual([])
  const data = records.filter((record) => record.type === 'toolCall/result').at(-1)!.data as { ok: boolean; result: { text: string; read?: { handle: string; through: number } } }
  return { ok: data.ok, text: data.result.text, ...(data.result.read === undefined ? {} : { read: data.result.read }) }
}

const numbersOf = (text: string): number[] => text.split('\n').flatMap((line) => (/^ *(\d+)\t/.exec(line) === null ? [] : [Number(/^ *(\d+)\t/.exec(line)![1])]))

describe('打开表与 read #号(task-model.md §3.1–3.3)', () => {
  it('大结果进打开表:模型拿到 #1;不写 offset 接着上次读,写 offset 只看不动位置,负数是最后几行;号与位置重启后都还在', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const big = await call(session, 'manual', {})
    expect(big.text).toContain('完整输出是 #1,用 read 读')
    expect(session.fold().handles['1']).toMatchObject({ name: 1, source: { kind: 'output' }, label: 'manual 的完整输出' })

    const first = await call(session, 'read', { path: '#1', limit: 100 })
    expect(numbersOf(first.text)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
    expect(first.read).toEqual({ handle: '1', through: 100 })

    const peek = await call(session, 'read', { path: '#1', offset: -3 })
    expect(numbersOf(peek.text)).toEqual([998, 999, 1000])
    expect(peek.read).toBeUndefined()
    expect(session.fold().readThrough['1']).toBe(100)

    world = await world.reopen()
    const reopened = await world.sessions.open(session.id)
    expect(reopened.fold().readThrough['1']).toBe(100)
    const next = await call(reopened, 'read', { path: '#1', limit: 100 })
    expect(numbersOf(next.text)[0]).toBe(101)
    expect(next.read).toEqual({ handle: '1', through: 200 })

    const again = await call(reopened, 'manual', {})
    expect(again.text).toContain('完整输出是 #2,用 read 读')
  }, 30_000)

  it('读到末尾再读答没有新内容;没有的号答打开表里没有;真叫 #1 的文件写 ./#1', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await call(session, 'manual', {})
    await call(session, 'read', { path: '#1', offset: 1, limit: 5 })
    for (let through = 0; through < MANUAL_LINES;) through = (await call(session, 'read', { path: '#1' })).read!.through
    const empty = await call(session, 'read', { path: '#1' })
    expect(empty.text).toContain(`没有新内容,共到第 ${MANUAL_LINES} 行`)
    expect(empty.read).toBeUndefined()
    expect(await call(session, 'read', { path: '#9' })).toMatchObject({ ok: true, text: expect.stringContaining('没有 #9') as unknown })
    await fs.writeFile(path.join(world.workdir, '#1'), '真文件')
    expect((await call(session, 'read', { path: './#1' })).text).toContain('真文件')
  }, 30_000)

  it('#0 按条读这条分支上的对话:从第 1 条起,用户那条带时间;接着读续上;写 offset 不动位置', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    for (let n = 1; n <= 3; n++) {
      world.fake.script([{ parts: [{ kind: 'text', text: `回答${n}` }] }])
      await session.send({ text: `问题${n}` })
      await session.idle()
    }
    const first = await call(session, 'read', { path: '#0', limit: 2 })
    expect(numbersOf(first.text)).toEqual([1, 2])
    expect(first.text).toContain('问题1')
    expect(first.text).toContain('回答1')
    expect(first.read).toEqual({ handle: '0', through: 2 })
    const rest = await call(session, 'read', { path: '#0', limit: 4 })
    expect(numbersOf(rest.text)).toEqual([3, 4, 5, 6])
    expect(rest.text).toContain('问题3')
    const tail = await call(session, 'read', { path: '#0', offset: 3, limit: 1 })
    expect(numbersOf(tail.text)).toEqual([3])
    expect(tail.read).toBeUndefined()
  }, 30_000)

  it('转到后台的调用的号就是它的名字:read #号 读它的输出,带它的状态;后端重启后号还在、说它不在跑了', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { yolo: true } })
    const started = await call(session, 'bash', { command: 'sleep 0.2; seq 1 5', wait: 0 })
    expect(started.ok).toBe(true)
    const name = Object.keys(session.fold().handles)[0]
    expect(session.fold().handles[name]).toMatchObject({ source: { kind: 'call' }, label: 'sleep 0.2; seq 1 5' })
    await waitFor(async () => (await call(session, 'read', { path: `#${name}`, offset: 1 })).text.includes('已退出(退出码 0)'))
    const log = await call(session, 'read', { path: `#${name}` })
    expect(numbersOf(log.text)).toEqual([1, 2, 3, 4, 5])

    world = await world.reopen()
    const reopened = await world.sessions.open(session.id)
    const after = await call(reopened, 'read', { path: `#${name}`, offset: -2 })
    expect(numbersOf(after.text)).toEqual([4, 5])
    expect(after.text).toContain('它已经不在跑了')
  }, 30_000)
})
