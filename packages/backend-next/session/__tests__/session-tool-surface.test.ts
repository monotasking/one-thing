import path from 'node:path'
import { promises as fs } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import type { PermissionDecision } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import { defineExtension } from '@onething/backend-next/extension'
import { Tool, ToolDeniedError, type ToolContext } from '@onething/backend-next/toolkit'
import { buildWorld, type World } from './session-world.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

describe('工具跑到一半问人', () => {
  class AskingTool extends Tool {
    readonly id = 'asker'
    readonly description = '跑到一半问人'
    readonly inputSchema = { type: 'object' }
    readonly decisions: PermissionDecision[] = []
    parse(args: unknown): unknown { return args }
    async run(_args: unknown, ctx: ToolContext): Promise<ToolResultData> {
      const decision = await ctx.sys.ask({ kind: 'probe_ask', title: '服务器问:可以读 ~/.ssh 吗' }).then(() => 'allow' as const, (err: unknown) => {
        if (err instanceof ToolDeniedError) return 'deny' as const
        throw err
      })
      this.decisions.push(decision)
      return { text: `答了 ${decision}` }
    }
  }

  const askingExtension = (tool: AskingTool) => defineExtension({
    manifest: { id: 'probe-asker', name: 'probe-asker', version: '0', description: '登记一只跑到一半问人的工具' },
    activate(api) { api.tools.register(tool) },
  })

  it('ctx.sys.ask 走同一张权限桌:账本 permission/asked 带这次调用的 id、那句话与动作种类;答了之后工具拿到决定', async () => {
    const tool = new AskingTool()
    const w = world = await buildWorld({ extensions: [askingExtension(tool)] })
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'asker', args: {} }] }, { parts: [{ kind: 'text', text: '问完了' }] }])
    const session = await w.sessions.create({ workdir: w.workdir })
    await session.send({ text: '去问' })
    await waitFor(() => session.pendingPermissions()[0]?.title === '服务器问:可以读 ~/.ssh 吗')
    const [question] = session.pendingPermissions()
    expect(question).toMatchObject({ toolCallId: 'c1', effects: ['probe_ask'] })
    session.respondPermission(question.requestId, 'deny')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(tool.decisions).toEqual(['deny'])
    const asked = (await session.records()).filter((r) => r.type === 'permission/asked').map((r) => r.data)
    expect(asked).toEqual([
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

describe('工具面就是挑选:核心不在挑选之外加东西', () => {
  const picker = defineExtension({
    manifest: { id: 'picker', name: 'picker', version: '0', description: '每个会话只挑 read,外加一个登记表里没有的名字' },
    activate(api) {
      api.stages.transform('settings', () => ({ presets: { tools: { value: ['read', 'tools_load'], from: { kind: 'preset', label: 'picker' } } } }))
    },
  })

  it('面上只有挑中且登记了的;模型硬调面外的工具答不在面上', async () => {
    const w = world = await buildWorld({ extensions: [picker] })
    w.fake.script([{ toolCalls: [{ id: 'x1', name: 'bash', args: { command: 'true', desc: '试一下' } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    const session = await w.sessions.create({ workdir: w.workdir })
    expect(session.task().settings.tools).toEqual(['read'])
    await session.send({ text: '跑一下' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(w.fake.requests.map((request) => request.tools.map((tool) => tool.name))).toEqual([['read'], ['read']])
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    expect(reply?.parts.find((p) => p.kind === 'tool')).toMatchObject({ toolId: 'bash', ok: false, result: { text: '工具 bash 不在本会话的工具面上' } })
  })
})

describe('旧账本里的 tools/loaded', () => {
  it('照样打得开、能接着聊;当时加载的工具不再进面', async () => {
    const first = world = await buildWorld()
    first.fake.script([{ parts: [{ kind: 'text', text: '第一轮' }] }, { parts: [{ kind: 'text', text: '第二轮' }] }])
    const session = await first.sessions.create({ workdir: first.workdir })
    await session.send({ text: '在吗' })
    await session.idle()
    const surface = session.task().settings.tools
    const [ledger] = (await fs.readdir(first.root, { recursive: true })).filter((name) => name.includes(session.id) && name.endsWith('.jsonl'))
    const records = await session.records()
    await fs.appendFile(path.join(first.root, ledger), `${JSON.stringify({ seq: records.at(-1)!.seq + 1, time: first.clock.now(), type: 'tools/loaded', data: { names: ['mcp:echo'], by: 'model' } })}\n`)
    const reopened = world = await first.reopen()
    const again = await reopened.sessions.open(session.id)
    expect(again.fold().meta.loadedTools).toEqual(['mcp:echo'])
    expect(again.task().settings.tools).toEqual(surface)
    await again.send({ text: '再说一句' })
    expect((await again.idle())?.outcome).toBe('completed')
  })
})

async function waitFor(condition: () => boolean, attempts = 200): Promise<void> {
  for (let i = 0; i < attempts && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}
