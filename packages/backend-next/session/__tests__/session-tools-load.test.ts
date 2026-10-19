import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import type { PermissionDecision } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import { defineExtension } from '@onething/backend-next/extension'
import { createStderrLogger } from '@onething/backend-next/logging'
import { Tool, type ToolContext } from '@onething/backend-next/toolkit'
import { agentExtension } from '../../extensions/agent/agent-extension.js'
import { buildWorld, type World } from './session-world.js'

class ProbeTool extends Tool {
  readonly description = '探针'
  readonly inputSchema = { type: 'object' }
  readonly effects: readonly string[] = []
  constructor(readonly id: string, readonly tier: 'resident' | 'on-demand') { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: `${this.id} 跑了` }) }
}

const probeTools = defineExtension({
  manifest: { id: 'probe-tools', name: 'probe-tools', version: '0', description: '登记两只按需工具 probe_a / probe_b 与集合 probe' },
  activate(api) {
    api.tools.register(new ProbeTool('probe_a', 'on-demand'))
    api.tools.register(new ProbeTool('probe_b', 'on-demand'))
    api.tools.registerSet({ id: 'probe', members: ['probe_a', 'probe_b'] })
  },
})

const RESIDENT_SURFACE = ['bash', 'read', 'send_file', 'tools_load', 'write']
const LOADED_SURFACE = ['bash', 'probe_a', 'probe_b', 'read', 'send_file', 'tools_load', 'write']
const LOCAL_SURFACE = ['bash', 'read', 'tools_load', 'write']
const LOCAL_LOADED_SURFACE = ['bash', 'probe_a', 'probe_b', 'read', 'tools_load', 'write']

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

describe('按需工具的加载', () => {
  it('登记表里没有按需工具时 tools_load 不进面;有了才进,按需工具本身不进', async () => {
    const plain = world = await buildWorld()
    expect((await plain.sessions.create({ workdir: plain.workdir })).environment().tools).toEqual(['bash', 'read', 'send_file', 'write'])
    await plain.dispose()
    const probed = world = await buildWorld({ extensions: [probeTools] })
    expect((await probed.sessions.create({ workdir: probed.workdir })).environment().tools).toEqual(RESIDENT_SURFACE)
  })

  it('模型调 tools_load:账本记 tools/loaded(by model);同一轮下一次请求起多出加载的工具、别的工具定义与 system 逐字不变;下一轮也在;重开世界折账后仍在', async () => {
    const first = world = await buildWorld({ extensions: [probeTools] })
    first.fake.script([
      { toolCalls: [{ id: 'l1', name: 'tools_load', args: { names: ['probe'] } }] },
      { toolCalls: [{ id: 'p1', name: 'probe_a', args: {} }] },
      { parts: [{ kind: 'text', text: '用上了' }] },
      { parts: [{ kind: 'text', text: '下一轮' }] },
    ])
    const session = await first.sessions.create({ workdir: first.workdir })
    await session.send({ text: '加载 probe 再用' })
    expect((await session.idle())?.outcome).toBe('completed')
    const [before, after] = first.fake.requests
    expect(before.tools.map((t) => t.name)).toEqual(RESIDENT_SURFACE)
    expect(after.tools.map((t) => t.name)).toEqual(LOADED_SURFACE)
    expect(JSON.stringify(after.tools.filter((t) => !t.name.startsWith('probe_')))).toBe(JSON.stringify(before.tools))
    expect(after.system).toBe(before.system)
    const records = await session.records()
    expect(records.filter((r) => r.type === 'tools/loaded').map((r) => r.data)).toEqual([{ names: ['probe'], by: 'model' }])
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    expect(reply?.parts.filter((p) => p.kind === 'tool').map((p) => (p.kind === 'tool' ? [p.toolId, p.ok, p.result] : null))).toEqual([
      ['tools_load', true, { text: '已加载:probe;下一次请求起可用' }],
      ['probe_a', true, { text: 'probe_a 跑了' }],
    ])
    expect(session.fold().meta.loadedTools).toEqual(['probe'])

    await session.send({ text: '再说一句' })
    await session.idle()
    expect(first.fake.requests[3].tools.map((t) => t.name)).toEqual(LOADED_SURFACE)
    expect(session.environment().tools).toEqual(LOADED_SURFACE)

    const reopened = world = await first.reopen()
    const again = await reopened.sessions.open(session.id)
    expect(again.fold().meta.loadedTools).toEqual(['probe'])
    expect(again.environment().tools).toEqual(LOADED_SURFACE)
  })

  it('tools_load 的名字不对:不存在的、常驻的各答对应文案,整条不落账、面不变', async () => {
    const w = world = await buildWorld({ extensions: [probeTools] })
    w.fake.script([
      { toolCalls: [{ id: 'l1', name: 'tools_load', args: { names: ['ghost'] } }, { id: 'l2', name: 'tools_load', args: { names: ['probe', 'read'] } }] },
      { parts: [{ kind: 'text', text: '没加载上' }] },
    ])
    const session = await w.sessions.create({ workdir: w.workdir })
    await session.send({ text: '乱加载' })
    await session.idle()
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    expect(reply?.parts.filter((p) => p.kind === 'tool').map((p) => (p.kind === 'tool' ? [p.ok, p.result] : null))).toEqual([
      [false, { text: '工具 tools_load 的参数不对:没有叫 ghost 的工具或工具集合;什么都没加载' }],
      [false, { text: '工具 tools_load 的参数不对:read 已在面上;什么都没加载' }],
    ])
    expect((await session.records()).some((r) => r.type === 'tools/loaded')).toBe(false)
    expect(w.fake.requests[1].tools.map((t) => t.name)).toEqual(RESIDENT_SURFACE)
  })

  it('装 agent 扩展、agent 把面整个换成 local 时:tools_load 照样在,加载过的照样补回来;chat 会话 agent 挑空也一样', async () => {
    const w = world = await buildWorld({ extensions: [probeTools, agentExtension] })
    const coding = await w.sessions.create({ workdir: w.workdir })
    expect(coding.environment().tools).toEqual(LOCAL_SURFACE)
    await coding.loadTools(['probe'])
    expect(coding.environment().tools).toEqual(LOCAL_LOADED_SURFACE)
    const chat = await w.sessions.create({})
    expect(chat.environment().tools).toEqual(['tools_load'])
    await chat.loadTools(['probe_b'])
    expect(chat.environment().tools).toEqual(['probe_b', 'tools_load'])
  })

  it('加载过的工具后来从登记表里没了(扩展停用):面里没它、tools_load 也走了,日志一行 warn 写着哪些名字,不炸;记录照旧在', async () => {
    const lines: string[] = []
    const w = world = await buildWorld({ extensions: [probeTools], log: createStderrLogger('test', (line) => { lines.push(line) }) })
    const session = await w.sessions.create({ workdir: w.workdir })
    await session.loadTools(['probe'])
    expect(session.environment().tools).toEqual(LOADED_SURFACE)
    await w.host.deactivate('probe-tools')
    expect(session.environment().tools).toEqual(['bash', 'read', 'send_file', 'write'])
    const warnings = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.level === 'warn' && row.msg === 'loaded tools are no longer registered')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({ sessionId: session.id, unknown: ['probe'] })
    expect(session.fold().meta.loadedTools).toEqual(['probe'])
    w.fake.script([{ parts: [{ kind: 'text', text: '还能聊' }] }])
    await session.send({ text: '在吗' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(w.fake.requests[0].tools.map((t) => t.name)).toEqual(['bash', 'read', 'send_file', 'write'])
  })

  it('session.loadTools 经 HTTP:落账 by user、答累加去重保序的全部名字;名字不存在答 TOOL_NOT_FOUND、常驻的答 TOOL_NOT_ON_DEMAND,都不落账', async () => {
    const w = world = await buildWorld({ extensions: [probeTools], http: true })
    const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
    const sessions = client.of(sessionContract)
    const { id } = await sessions.commands.create({ workdir: w.workdir })
    expect(await sessions.commands.loadTools({ sessionId: id, names: ['probe_b'] })).toEqual({ loadedTools: ['probe_b'] })
    expect(await sessions.commands.loadTools({ sessionId: id, names: ['probe', 'probe_b'] })).toEqual({ loadedTools: ['probe_b', 'probe'] })
    await expect(sessions.commands.loadTools({ sessionId: id, names: ['probe', 'ghost'] })).rejects.toMatchObject({ code: 'TOOL_NOT_FOUND' })
    await expect(sessions.commands.loadTools({ sessionId: id, names: ['local'] })).rejects.toMatchObject({ code: 'TOOL_NOT_ON_DEMAND' })
    const { records } = await sessions.queries.ledger({ sessionId: id })
    expect(records.filter((r) => r.type === 'tools/loaded').map((r) => r.data)).toEqual([{ names: ['probe_b'], by: 'user' }, { names: ['probe', 'probe_b'], by: 'user' }])
    expect((await sessions.queries.environment({ sessionId: id })).tools).toEqual(LOADED_SURFACE)
  })
})

describe('工具跑到一半问人', () => {
  class AskingTool extends Tool {
    readonly id = 'asker'
    readonly description = '跑到一半问人'
    readonly inputSchema = { type: 'object' }
    readonly effects: readonly string[] = ['probe_ask']
    readonly decisions: PermissionDecision[] = []
    parse(args: unknown): unknown { return args }
    async run(_args: unknown, ctx: ToolContext): Promise<ToolResultData> {
      const decision = await ctx.askPermission('服务器问:可以读 ~/.ssh 吗')
      this.decisions.push(decision)
      return { text: `答了 ${decision}` }
    }
  }

  const askingExtension = (tool: AskingTool) => defineExtension({
    manifest: { id: 'probe-asker', name: 'probe-asker', version: '0', description: '登记一只跑到一半问人的工具' },
    activate(api) { api.tools.register(tool) },
  })

  it('askPermission 走同一张权限桌:账本 permission/asked 带这次调用的 id 与那句话、效果缺省是工具的效果;答了之后工具拿到决定', async () => {
    const tool = new AskingTool()
    const w = world = await buildWorld({ extensions: [askingExtension(tool)] })
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'asker', args: {} }] }, { parts: [{ kind: 'text', text: '问完了' }] }])
    const session = await w.sessions.create({ workdir: w.workdir })
    await session.send({ text: '去问' })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    await waitFor(() => session.pendingPermissions()[0]?.title === '服务器问:可以读 ~/.ssh 吗')
    const [question] = session.pendingPermissions()
    expect(question).toMatchObject({ toolCallId: 'c1', effects: ['probe_ask'] })
    session.respondPermission(question.requestId, 'deny')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(tool.decisions).toEqual(['deny'])
    const asked = (await session.records()).filter((r) => r.type === 'permission/asked').map((r) => r.data)
    expect(asked).toEqual([
      expect.objectContaining({ toolCallId: 'c1', effects: ['probe_ask'] }),
      expect.objectContaining({ requestId: question.requestId, toolCallId: 'c1', title: '服务器问:可以读 ~/.ssh 吗', effects: ['probe_ask'] }),
    ])
    const answered = (await session.records()).filter((r) => r.type === 'permission/answered').map((r) => r.data)
    expect(answered.at(-1)).toEqual({ requestId: question.requestId, decision: 'deny', by: 'user' })
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    expect(reply?.parts.find((p) => p.kind === 'tool')).toMatchObject({ ok: true, result: { text: '答了 deny' }, decision: 'allow' })
  })

  it('等那张卡时中止:工具拿到 deny、卡记 by aborted、这一轮 aborted', async () => {
    const tool = new AskingTool()
    const w = world = await buildWorld({ extensions: [askingExtension(tool)] })
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'asker', args: {} }] }])
    const session = await w.sessions.create({ workdir: w.workdir })
    await session.send({ text: '去问' })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    await waitFor(() => session.pendingPermissions()[0]?.title === '服务器问:可以读 ~/.ssh 吗')
    const [question] = session.pendingPermissions()
    expect(session.abort('user')).toBe(true)
    expect((await session.idle())?.outcome).toBe('aborted')
    expect(tool.decisions).toEqual(['deny'])
    const answered = (await session.records()).filter((r) => r.type === 'permission/answered').map((r) => r.data)
    expect(answered.at(-1)).toEqual({ requestId: question.requestId, decision: 'deny', by: 'aborted' })
    expect(session.pendingPermissions()).toEqual([])
    expect(w.fake.requests).toHaveLength(1)
  })
})

describe('environment 的 noTools', () => {
  const quietChannel = defineExtension({
    manifest: { id: 'quiet-channel', name: 'quiet-channel', version: '0', description: '渠道 im 的会话写 noTools', channels: ['im'] },
    activate(api) {
      api.stages.transform('environment', (environment) => (environment.channel?.id === 'im' ? { noTools: true } : {}))
    },
  })

  it('一只扩展写 noTools true:工具面是空的(压过 agent 挑的常驻工具、tools_load 与用户加载过的按需工具),请求不带工具,模型硬调也不跑;与 agent 写 tools 不算冲突;别的会话照旧', async () => {
    const w = world = await buildWorld({ extensions: [probeTools, agentExtension, quietChannel] })
    w.fake.script([{ toolCalls: [{ id: 'x1', name: 'bash', args: { command: 'echo hi' } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    const quiet = await w.sessions.create({ channel: { id: 'im', peer: { kind: 'user', id: 'p1' } } })
    const loud = await w.sessions.create({ workdir: w.workdir })
    await quiet.loadTools(['probe'])
    expect(quiet.environment()).toMatchObject({ noTools: true, tools: [] })
    expect(loud.environment().noTools).toBe(false)
    expect(loud.environment().tools).toEqual(LOCAL_SURFACE)
    await quiet.send({ text: '跑个命令' })
    expect((await quiet.idle())?.outcome).toBe('completed')
    expect(w.fake.requests.map((request) => request.tools)).toEqual([[], []])
    const reply = quiet.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    expect(reply?.parts.find((p) => p.kind === 'tool')).toMatchObject({ toolId: 'bash', ok: false, result: { text: '工具 bash 不在本会话的工具面上' } })
  })
})

async function waitFor(condition: () => boolean, attempts = 200): Promise<void> {
  for (let i = 0; i < attempts && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}
