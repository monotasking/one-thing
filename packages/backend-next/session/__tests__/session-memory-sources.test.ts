import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { extensionsContract } from '@onething/contract/extensions'
import { sessionContract } from '@onething/contract/session'
import { taskContract } from '@onething/contract/task'
import type { ToolResultData } from '@onething/contract/stages'
import { defineExtension, type ExtensionDefinition } from '@onething/backend-next/extension'
import { Tool } from '@onething/backend-next/toolkit'
import { agentExtension } from '../../extensions/agent/agent-extension.js'
import { projectInstructionsExtension } from '../../extensions/project-instructions/project-instructions-extension.js'
import { threadsExtension } from '../../extensions/threads/threads-extension.js'
import { workspaceExtension } from '../../extensions/workspace/workspace-extension.js'
import { buildWorld, type World } from './session-world.js'

class ProbeTool extends Tool {
  readonly description: string
  readonly inputSchema = { type: 'object' }
  constructor(readonly id: string, readonly tier: 'resident' | 'on-demand') {
    super()
    this.description = `${id} 的说明`
  }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: `${this.id} 跑了` }) }
}

const probeTools = defineExtension({
  manifest: { id: 'probe-tools', name: '探针工具', version: '0', description: '登记两只按需工具 probe_a / probe_b、集合 probe,与一只常驻工具 probe_resident' },
  activate(api) {
    api.tools.register(new ProbeTool('probe_a', 'on-demand'))
    api.tools.register(new ProbeTool('probe_b', 'on-demand'))
    api.tools.register(new ProbeTool('probe_resident', 'resident'))
    api.tools.registerSet({ id: 'probe', members: ['probe_a', 'probe_b'] })
    api.tools.registerSet({ id: 'probe_plain', members: ['probe_resident'] })
  },
})

const lateSystem = defineExtension({
  manifest: { id: 'late-system', name: '晚到的说明', version: '0', description: '往 system 里追加一段 late,往每轮块追加一块 late', stages: { memory: { after: ['agent'] } } },
  activate(api) {
    api.stages.transform('memory', () => ({ system: [{ id: 'late', text: '晚到的一段', order: 50 }], turn: [{ key: 'late', text: '晚到的一块' }] }))
  },
})

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

async function open(extensions: ExtensionDefinition[]) {
  const w = world = await buildWorld({ extensions, http: true })
  const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
  return { w, sessions: client.of(sessionContract), tasks: client.of(taskContract), extensions: client.of(extensionsContract) }
}

describe('session.tools:工具目录', () => {
  it('编程会话:每只工具一行(常驻与按需、说明、来源、在不在面上),只列含按需工具的集合;点名加载之后集合与成员都记成加载过、进面', async () => {
    const { w, sessions } = await open([probeTools, agentExtension])
    const { id } = await sessions.commands.create({ workdir: w.workdir })
    const before = await sessions.queries.tools({ sessionId: id })
    expect(before.loadable).toBe(true)
    expect(before.items.map((item) => item.name)).toEqual(['bash', 'edit', 'exit', 'probe', 'probe_a', 'probe_b', 'probe_resident', 'read', 'stop', 'tools_load', 'write'])
    expect(before.items.find((item) => item.name === 'bash')).toEqual({ name: 'bash', kind: 'tool', tier: 'resident', description: expect.any(String), origin: 'core', members: [], onSurface: true, loaded: false })
    expect(before.items.find((item) => item.name === 'probe')).toEqual({ name: 'probe', kind: 'set', tier: 'on-demand', description: '', origin: 'ext:probe-tools', members: ['probe_a', 'probe_b'], onSurface: false, loaded: false })
    expect(before.items.find((item) => item.name === 'probe_a')).toEqual({ name: 'probe_a', kind: 'tool', tier: 'on-demand', description: 'probe_a 的说明', origin: 'ext:probe-tools', members: [], onSurface: false, loaded: false })
    expect(before.items.find((item) => item.name === 'probe_resident')).toMatchObject({ tier: 'resident', onSurface: false })

    await sessions.commands.loadTools({ sessionId: id, names: ['probe_b'] })
    const partly = await sessions.queries.tools({ sessionId: id })
    expect(partly.items.filter((item) => item.loaded).map((item) => item.name)).toEqual(['probe_b'])
    expect(partly.items.find((item) => item.name === 'probe_b')?.onSurface).toBe(true)

    await sessions.commands.loadTools({ sessionId: id, names: ['probe'] })
    const loaded = await sessions.queries.tools({ sessionId: id })
    expect(loaded.items.filter((item) => item.loaded).map((item) => item.name)).toEqual(['probe', 'probe_a', 'probe_b'])
    expect(loaded.items.filter((item) => item.onSurface).map((item) => item.name)).toEqual(['bash', 'edit', 'probe', 'probe_a', 'probe_b', 'read', 'stop', 'tools_load', 'write'])
  })

  it('聊天会话的 agent 没挑 tools_load:loadable 为假,目录照列;会话不在答 SESSION_NOT_FOUND', async () => {
    const { w, sessions } = await open([probeTools, agentExtension])
    const { id } = await sessions.commands.create({})
    const catalog = await sessions.queries.tools({ sessionId: id })
    expect(catalog.loadable).toBe(false)
    expect(catalog.items.some((item) => item.name === 'probe')).toBe(true)
    expect(catalog.items.every((item) => !item.onSurface)).toBe(true)
    await expect(sessions.queries.tools({ sessionId: 'ghost' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })
})

describe('session.memorySources:说明原文与来源', () => {
  it('system 按发出去的次序给原文与来源(agent 段、核心的工具用法段、项目说明段),每轮块给 key 与来源;追加它的扩展记成 ext:<id>', async () => {
    const { w, sessions, tasks } = await open([agentExtension, workspaceExtension, projectInstructionsExtension, lateSystem])
    await fs.writeFile(path.join(w.workdir, 'AGENTS.md'), '# 规矩\n先读再改')
    const { id } = await sessions.commands.create({ workdir: w.workdir })
    await waitFor(async () => (await sessions.queries.memorySources({ sessionId: id })).system.some((segment) => segment.id === 'project'))
    const sources = await sessions.queries.memorySources({ sessionId: id })
    expect(sources.system.map(({ id: segment, by }) => [segment, by])).toEqual([
      ['agent', 'ext:agent'],
      ['tools', 'core'],
      ['late', 'ext:late-system'],
      ['project', 'ext:project-instructions'],
    ])
    expect(sources.system.find((segment) => segment.id === 'project')?.text).toBe('<project-instructions>\n# 规矩\n先读再改\n</project-instructions>')
    expect(sources.system.find((segment) => segment.id === 'tools')?.text).toMatch(/^<tool-usage>/)
    expect([...sources.turn].sort((a, b) => a.key.localeCompare(b.key))).toEqual([
      { key: 'cwd', by: 'ext:workspace' },
      { key: 'date', by: 'ext:workspace' },
      { key: 'host', by: 'ext:workspace' },
      { key: 'late', by: 'ext:late-system' },
    ])
    const { memory } = await tasks.queries.describe({ id })
    expect(memory?.turn.map((block) => block.key)).toEqual(sources.turn.map((block) => block.key))
  })

  it('内置扩展放进内存的每一段、每一块,都在它自己的清单里声明了名字;extensions.list 带出这些名字,没声明的扩展没有这一格', async () => {
    const { w, sessions, extensions } = await open([agentExtension, workspaceExtension, projectInstructionsExtension, threadsExtension, probeTools])
    await fs.writeFile(path.join(w.workdir, 'AGENTS.md'), '项目说明')
    const coding = (await sessions.commands.create({ workdir: w.workdir })).id
    const project = (await sessions.commands.create({ kind: 'project', workdir: w.workdir })).id
    await sessions.commands.create({ parentSessionId: project })
    const rows = await extensions.queries.list({})
    const declared = new Map(rows.map((row) => [`ext:${row.id}`, row.memory]))
    expect(declared.get('ext:probe-tools')).toBeUndefined()
    expect(declared.get('ext:workspace')).toEqual({ turn: { cwd: '当前目录', host: '后端进程', names: '能写的名字', background: '后台调用', date: '日期' } })
    const seen: string[] = []
    for (const sessionId of [coding, project]) {
      await waitFor(async () => (await sessions.queries.memorySources({ sessionId })).system.some((segment) => segment.id === 'project'))
      const sources = await sessions.queries.memorySources({ sessionId })
      for (const segment of sources.system.filter((s) => s.by !== 'core')) {
        expect(declared.get(segment.by)?.system?.[segment.id], `${segment.by} 没声明 system 段 ${segment.id}`).toEqual(expect.any(String))
        seen.push(segment.id)
      }
      for (const block of sources.turn) {
        expect(declared.get(block.by)?.turn?.[block.key], `${block.by} 没声明每轮块 ${block.key}`).toEqual(expect.any(String))
        seen.push(block.key)
      }
    }
    expect([...new Set(seen)].sort()).toEqual(['agent', 'cwd', 'date', 'host', 'names', 'project'])
  })
})

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5_000
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('等不到')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
