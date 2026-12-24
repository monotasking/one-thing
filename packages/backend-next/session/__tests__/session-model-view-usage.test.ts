import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RequestBudget } from '@onething/contract/session-records'
import { agentExtension } from '../../extensions/agent/agent-extension.js'
import { composeSystem } from '../session-model-view.js'
import { buildWorld, type World } from './session-world.js'

let world: World | null = null
afterEach(async () => { await world?.dispose(); world = null })

const sectionsOf = (system: string): string[] => {
  const usage = /<tool-usage>\n([\s\S]*?)\n<\/tool-usage>/.exec(system)
  return usage === null ? [] : [...usage[1].matchAll(/^\[(\w+)\]$/gm)].map((m) => m[1])
}
const systemBudget = async (records: Promise<readonly { type: string; data: unknown }[]>): Promise<string[]> =>
  ((await records).find((r) => r.type === 'request/recipe')?.data as { budget: RequestBudget }).budget.segments.filter((s) => s.group === 'system').map((s) => s.name)

describe('系统提示里的工具用法段', () => {
  it('coding 会话:请求的系统提示带 <tool-usage>,四只核心工具各一小节、按 id 排;请求配方的 system 组多一段 tools', async () => {
    world = await buildWorld()
    world.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '看看仓库' })
    await session.idle()
    const request = world.fake.requests[0]
    expect(request.system.startsWith('<tool-usage>\n[bash]\n')).toBe(true)
    expect(request.system.endsWith('\n</tool-usage>')).toBe(true)
    expect(sectionsOf(request.system)).toEqual(['bash', 'edit', 'read', 'write'])
    expect(request.tools.map((t) => t.name)).toEqual(['bash', 'edit', 'read', 'stop', 'write'])
    expect(request.tools.map((t) => Object.keys(t).sort())).toEqual(Array(5).fill(['description', 'inputSchema', 'name', 'origin']))
    expect(await systemBudget(session.records())).toEqual(['tools'])
  })

  it('没装 agent 扩展的 chat 会话也带:核心缺省面不认会话种类,是全部常驻工具;按种类给空面是 agent 扩展的事(见 agent-extension.test.ts)', async () => {
    world = await buildWorld()
    world.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    const session = await world.sessions.create({})
    expect(session.task().identity.kind).toBe('chat')
    await session.send({ text: '你好' })
    await session.idle()
    expect(sectionsOf(world.fake.requests[0].system)).toEqual(['bash', 'edit', 'read', 'write'])
  })

  it('agent 把工具面裁成只有 read:用法段只剩 [read] 一小节,排在 agent 段之后;没被挑中的工具,用法不在段里', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-usage-'))
    const agents = path.join(root, 'store', 'ext', 'agent', 'truth')
    await fs.mkdir(agents, { recursive: true })
    await fs.writeFile(path.join(agents, 'reader.md'), '---\nname: reader\ntools: read\n---\n你只读不写。\n')
    world = await buildWorld({ root, extensions: [agentExtension] })
    await world.settings.patch('agent', { active: { chat: null, coding: 'reader' } }, 'default')
    world.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    expect(session.task().settings.tools).toEqual(['read'])
    await session.send({ text: '看看 a.txt' })
    await session.idle()
    const request = world.fake.requests[0]
    expect(request.tools.map((t) => t.name)).toEqual(['read'])
    expect(sectionsOf(request.system)).toEqual(['read'])
    expect(request.system.startsWith('你只读不写。\n\n<tool-usage>\n[read]\n')).toBe(true)
    expect(request.system).not.toContain('[bash]')
    expect(await systemBudget(session.records())).toEqual(['agent', 'tools'])
  })

  it('composeSystem:没有一只带用法就没有 tools 段;tools 段 order 0,落在 −100 与 100 之间;replace 整份替换,用法段也不带', () => {
    expect(composeSystem({ mode: 'compose' }, [], [])).toEqual({ system: '', attribution: { system: [] } })
    const composed = composeSystem({ mode: 'compose' }, [{ id: 'late', text: '后', order: 100 }, { id: 'early', text: '前', order: -100 }], [{ id: 'bash', usage: '用法 B' }, { id: 'write', usage: '用法 W' }])
    expect(composed.attribution.system.map((s) => s.name)).toEqual(['early', 'tools', 'late'])
    expect(composed.system).toBe('前\n\n<tool-usage>\n[bash]\n用法 B\n\n[write]\n用法 W\n</tool-usage>\n\n后')
    expect(composeSystem({ mode: 'replace', text: '整份' }, [{ id: 'early', text: '前', order: -100 }], [{ id: 'bash', usage: '用法 B' }])).toEqual({ system: '整份', attribution: { system: [{ name: 'replace', text: '整份' }] } })
  })
})
