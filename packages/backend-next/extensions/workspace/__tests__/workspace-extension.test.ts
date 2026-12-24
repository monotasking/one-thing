import type { TaskMemory } from '@onething/contract/stages'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { agentExtension } from '../../agent/agent-extension.js'
import { formatLocalDate, hostLine, msUntilNextLocalMidnight, workspaceExtension } from '../workspace-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [workspaceExtension] }) })
afterEach(async () => { await world.dispose() })

const reminder = (requestIndex: number): string => (world.fake.requests[requestIndex].messages.filter((m) => m.role === 'system').at(-1)!.content[0] as { text: string }).text

describe('workspace 扩展', () => {
  it('第一轮的环境块有 cwd、host 与 date;同一天里下一轮没有环境块;过了本地午夜环境重算,新一轮的块里只有新的 date,旧轮的块原样留着', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一' })
    await session.idle()
    const lines = reminder(0).split('\n')
    expect(lines[0]).toBe('<system-reminder>')
    expect(lines[1].startsWith(`cwd: ${world.workdir} (`)).toBe(true)
    expect(lines[1]).toMatch(/ \(\w+, [\w.-]+\)$/)
    expect(lines[1]).toMatch(/\([^,)]+,[^)]+\)$/)
    expect(lines[2]).toBe(`host: this session runs inside the onething backend, pid ${process.pid}, store ${world.storage.root}, started by a direct command`)
    expect(lines[3]).toBe(`date: ${formatLocalDate(world.clock.now())}`)
    expect(lines[4]).toBe('</system-reminder>')
    await session.send({ text: '二' })
    await session.idle()
    expect(world.fake.requests[1].messages.filter((m) => m.role === 'system')).toHaveLength(1)
    const before = formatLocalDate(world.clock.now())
    world.clock.advance(msUntilNextLocalMidnight(world.clock.now()) + 5)
    const after = formatLocalDate(world.clock.now())
    expect(after).not.toBe(before)
    await session.send({ text: '三' })
    await session.idle()
    expect(reminder(2)).toBe(`<system-reminder>\ndate: ${after}\n</system-reminder>`)
    const systems = world.fake.requests[2].messages.filter((m) => m.role === 'system')
    expect(systems).toHaveLength(2)
    expect((systems[0].content[0] as { text: string }).text).toBe(reminder(0))
  })

  it('host 只给工具面上有 bash 的会话:编程会话与线程有,项目主聊天没有;由谁拉起跟着装配那一刻给的值走', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [agentExtension, workspaceExtension], launchedBy: 'desktop' })
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    const coding = await world.sessions.create({ workdir: world.workdir })
    const hostOf = (task: { readonly settings: { readonly tools: readonly string[] }; readonly memory: TaskMemory }) => ({ bash: task.settings.tools.includes('bash'), host: task.memory.turn.find((block) => block.key === 'host')?.text ?? null })
    const expected = `this session runs inside the onething backend, pid ${process.pid}, store ${world.storage.root}, started by the onething desktop app`
    expect(hostOf(coding.task())).toEqual({ bash: true, host: expected })
    expect(hostOf(thread.task())).toEqual({ bash: true, host: expected })
    expect(hostOf(project.task())).toEqual({ bash: false, host: null })
  })

  it('由谁拉起:桌面与命令行写全名,没给就是直接敲命令起的,不认识的原样写', () => {
    const line = (launchedBy: string | null) => hostLine({ pid: 7, storeRoot: '/s', launchedBy }).split('started by ')[1]
    expect([line('desktop'), line('cli'), line(null), line('launchd')]).toEqual(['the onething desktop app', 'the onething-next CLI', 'a direct command', 'launchd'])
  })

  it('权限不进环境块:先问与直接动手两种状态下,项目、线程、聊天会话的环境块里都没有权限这一块,切开关也不改环境块', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    const chat = await world.sessions.create({})
    const keysOf = (task: { readonly memory: TaskMemory }) => task.memory.turn.map((block) => block.key)
    const before = [keysOf(project.task()), keysOf(thread.task()), keysOf(chat.task())]
    expect(before.flat()).not.toContain('permissions')
    await project.configure({ set: { yolo: true } })
    await chat.configure({ set: { yolo: true } })
    expect([keysOf(project.task()), keysOf(thread.task()), keysOf(chat.task())]).toEqual(before)
  })
})
