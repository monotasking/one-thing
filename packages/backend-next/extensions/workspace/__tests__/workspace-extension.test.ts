import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeSandbox } from '../../../permission/__tests__/permission-sandbox-fake.js'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { PERMISSION_MODE_LINES, formatLocalDate, msUntilNextLocalMidnight, workspaceExtension } from '../workspace-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [workspaceExtension] }) })
afterEach(async () => { await world.dispose() })

const reminder = (requestIndex: number): string => (world.fake.requests[requestIndex].messages.filter((m) => m.role === 'system').at(-1)!.content[0] as { text: string }).text

describe('workspace 扩展', () => {
  it('workdir、permissions 与 date 三块进每轮的环境块;过了本地午夜环境重算,新一轮的块里 date 是新的一天,旧轮的块原样留着', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一' })
    await session.idle()
    const lines = reminder(0).split('\n')
    expect(lines[0]).toBe('<system-reminder>')
    expect(lines[1].startsWith(`workdir: ${world.workdir}(`)).toBe(true)
    expect(lines[1]).toMatch(/\([^,)]+,[^)]+\)$/)
    expect(lines[2]).toBe(`permissions: ${PERMISSION_MODE_LINES.normalWithoutSandbox}`)
    expect(lines[3]).toBe(`date: ${formatLocalDate(world.clock.now())}`)
    expect(lines[4]).toBe('</system-reminder>')
    const before = formatLocalDate(world.clock.now())
    world.clock.advance(msUntilNextLocalMidnight(world.clock.now()) + 5)
    const after = formatLocalDate(world.clock.now())
    expect(after).not.toBe(before)
    await session.send({ text: '二' })
    await session.idle()
    const next = reminder(1).split('\n')
    expect(next).toHaveLength(5)
    expect(next[1]).toBe(lines[1])
    expect(next[3]).toBe(`date: ${after}`)
    const systems = world.fake.requests[1].messages.filter((m) => m.role === 'system')
    expect(systems).toHaveLength(2)
    expect((systems[0].content[0] as { text: string }).text).toBe(reminder(0))
  })

  it('permissions 一块跟着开关走:YOLO 打开后下一轮写 YOLO 模式;项目里的线程读项目的开关;没有工作目录的会话没有这一块', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    const chat = await world.sessions.create({})
    const blockOf = (env: { promptTurn: readonly { key: string; text: unknown }[] }) => env.promptTurn.find((block) => block.key === 'permissions')?.text
    expect([blockOf(project.environment()), blockOf(thread.environment()), blockOf(chat.environment())]).toEqual([PERMISSION_MODE_LINES.normalWithoutSandbox, PERMISSION_MODE_LINES.normalWithoutSandbox, undefined])
    await project.setYolo(true)
    expect([blockOf(project.environment()), blockOf(thread.environment())]).toEqual([PERMISSION_MODE_LINES.yolo, PERMISSION_MODE_LINES.yolo])
    await chat.setYolo(true)
    expect(blockOf(chat.environment())).toBeUndefined()
  })

  it('本机有沙箱时普通模式那一行说命令在沙箱里跑、出沙箱要带 outsideSandbox;环境的 sandbox 一格是核心给的事实;YOLO 照旧一行', async () => {
    const sandboxed = await buildWorld({ extensions: [workspaceExtension], sandbox: new FakeSandbox() })
    try {
      const session = await sandboxed.sessions.create({ workdir: sandboxed.workdir })
      const permissions = () => session.environment().promptTurn.find((block) => block.key === 'permissions')?.text
      expect([session.environment().sandbox, permissions()]).toEqual([true, PERMISSION_MODE_LINES.normal])
      expect(PERMISSION_MODE_LINES.normal).toContain('outsideSandbox')
      await session.setYolo(true)
      expect(permissions()).toBe(PERMISSION_MODE_LINES.yolo)
    } finally {
      await sandboxed.dispose()
    }
    const plain = await world.sessions.create({ workdir: world.workdir })
    expect(plain.environment().sandbox).toBe(false)
  })
})
