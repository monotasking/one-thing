import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { formatLocalDate, msUntilNextLocalMidnight, workspaceExtension } from '../workspace-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [workspaceExtension] }) })
afterEach(async () => { await world.dispose() })

const reminder = (requestIndex: number): string => (world.fake.requests[requestIndex].messages.filter((m) => m.role === 'system').at(-1)!.content[0] as { text: string }).text

describe('workspace 扩展', () => {
  it('workdir 与 date 两块进每轮的环境块;过了本地午夜环境重算,新一轮的块里 date 是新的一天,旧轮的块原样留着', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一' })
    await session.idle()
    const lines = reminder(0).split('\n')
    expect(lines[0]).toBe('<system-reminder>')
    expect(lines[1].startsWith(`workdir: ${world.workdir}(`)).toBe(true)
    expect(lines[1]).toMatch(/\([^,)]+,[^)]+\)$/)
    expect(lines[2]).toBe(`date: ${formatLocalDate(world.clock.now())}`)
    expect(lines[3]).toBe('</system-reminder>')
    const before = formatLocalDate(world.clock.now())
    world.clock.advance(msUntilNextLocalMidnight(world.clock.now()) + 5)
    const after = formatLocalDate(world.clock.now())
    expect(after).not.toBe(before)
    await session.send({ text: '二' })
    await session.idle()
    const next = reminder(1).split('\n')
    expect(next).toHaveLength(4)
    expect(next[1]).toBe(lines[1])
    expect(next[2]).toBe(`date: ${after}`)
    const systems = world.fake.requests[1].messages.filter((m) => m.role === 'system')
    expect(systems).toHaveLength(2)
    expect((systems[0].content[0] as { text: string }).text).toBe(reminder(0))
  })
})
