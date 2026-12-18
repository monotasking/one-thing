import { ownWorkdir } from '@onething/contract/session-fold'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineExtension } from '@onething/backend-next/extension'
import { PART_CHUNK_SIGNAL, type PartChunkSignal } from '@onething/backend-next/provider-call'
import { SIGNAL_BATCH_MS } from '@onething/backend-next/signal'
import { Tool, writeTool } from '@onething/backend-next/toolkit'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type RequestBudget, type RequestRecipe, type SealedSessionRecord } from '@onething/contract/session-records'
import { historyCompactExtension } from '../../extensions/history-compact/history-compact-extension.js'
import { RunRejectedError, type Session } from '../session-commands.js'
import type { SendResult } from '../session-delivery.js'
import { localExecutor } from '../session-local-loop.js'
import type { RunExecutor, RunHandle } from '../session-run.js'
import { hashText } from '../session-recorder.js'
import { buildWorld, turnWithSteering, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld() })
afterEach(async () => { await world.dispose() })

describe('一轮对话', () => {
  it('两次模型请求 + 一次自动放行的工具:账本、折账、环境指纹、第二次请求带工具结果', async () => {
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'const a = 1')
    world.fake.script([
      { parts: [{ kind: 'text', text: '我看看' }], toolCalls: [{ id: 't1', name: 'read', args: { path: 'a.txt' } }] },
      { parts: [{ kind: 'reasoning', text: '读到了' }, { kind: 'text', text: 'a 等于 1' }] },
    ])
    const session = await world.sessions.create({ title: '一轮', workdir: world.workdir })
    const sent = await session.send({ text: '读一下 a.txt' })
    expect(sent.steered).toBe(false)
    const result = await session.idle()
    expect(result?.outcome).toBe('completed')
    expect(result?.requests).toBe(2)

    const folded = session.fold()
    const reply = folded.messages[1] as FoldedAssistantMessage
    expect(reply.status).toBe('completed')
    expect(reply.parts.map((p) => p.kind)).toEqual(['text', 'tool', 'reasoning', 'text'])
    expect(reply.parts[1]).toMatchObject({ kind: 'tool', toolId: 'read', status: 'done', ok: true })
    expect(String((reply.parts[1] as { result: { text: string } }).result.text)).toBe('1\tconst a = 1\n[第 1–1 行,到文件末尾]')
    expect(reply.usage?.inputTokens).toBeGreaterThan(0)

    const types = (await session.records()).map((r) => r.type)
    expect(types).toEqual([
      'ledger/opened', 'session/created', 'message/user', 'run/start',
      'request/recipe', 'part/end', 'request/response', 'toolCall/call', 'toolCall/result',
      'request/recipe', 'part/end', 'part/end', 'request/response', 'run/end',
    ])
    const start = (await session.records()).find((r) => r.type === 'run/start')
    expect((start?.data as { environmentHash: string }).environmentHash).toBe(session.task().inputsHash)
    expect(world.fake.requests).toHaveLength(2)
    const second = world.fake.requests[1]
    expect(second.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(second.messages[1].content.map((p) => p.kind)).toEqual(['text', 'tool_use', 'tool_result'])
    const toolResult = second.messages[1].content[2]
    expect(toolResult).toMatchObject({ kind: 'tool_result', toolUseId: 't1' })
    expect(String((toolResult as { content: string }).content)).toContain('const a = 1')
    expect(world.permissions.pending()).toEqual([])
    const budgets = (await session.records()).filter((r) => r.type === 'request/recipe').map((r) => (r.data as { budget: RequestBudget }).budget)
    expect(budgets).toHaveLength(2)
    const tools = budgets[0].segments.filter((s) => s.group === 'tools')
    expect(tools.map((s) => `${s.origin}:${s.name}`).sort()).toEqual(['core:bash', 'core:read', 'core:send_file', 'core:stop', 'core:write'])
    expect(budgets[0].segments.filter((s) => s.group === 'history').map((s) => s.name)).toEqual(['user'])
    expect(budgets[0].totalChars).toBe(budgets[0].segments.reduce((n, s) => n + s.chars, 0))
    expect(budgets[0].totalTokens).toBe(budgets[0].segments.reduce((n, s) => n + s.tokens, 0))
    expect(budgets[0].method).toBe('chars/4')
    expect(budgets[0].calibration).toBe(1)
    expect(budgets[1].calibration).not.toBe(1)
    expect(budgets[1].segments.filter((s) => s.group === 'history').map((s) => s.name).sort()).toEqual(['assistant', 'user'])
    const latest = await session.budget()
    expect(latest).toMatchObject({ requestIndex: 1, budget: budgets[1] })
    expect(latest?.usage?.inputTokens).toBeGreaterThan(0)
  })

  it('扩展登记的工具进工具面、来源记 ext:<id>、模型调得到;环境的 tools 一格决定本会话给模型的工具面', async () => {
    class EchoTool extends Tool<{ text: string }> {
      readonly id = 'echo'
      readonly description = '原样返回'
      readonly inputSchema = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
      readonly effects: readonly string[] = []
      parse(args: unknown): { text: string } { return { text: this.requireString(args, 'text') } }
      run(args: { text: string }): Promise<{ text: string }> { return Promise.resolve({ text: `echo:${args.text}` }) }
    }
    const other = await buildWorld({ extensions: [
      defineExtension({ manifest: { id: 'echoer', name: 'echoer', version: '0', description: '登记 echo 工具' }, activate(api) { api.tools.register(new EchoTool()) } }),
      defineExtension({ manifest: { id: 'narrower', name: 'narrower', version: '0', description: '窄目录里不给 bash' }, activate(api) {
        api.stages.transform('settings', ({ own }) => (String(own.workdir).endsWith('narrow') ? { presets: { tools: { value: ['echo', 'read', 'send_file', 'write'], from: { kind: 'preset', label: '窄目录' } } } } : undefined))
      } }),
    ] })
    try {
      other.fake.script([{ toolCalls: [{ id: 't1', name: 'echo', args: { text: 'hi' } }] }, { parts: [{ kind: 'text', text: '好了' }] }])
      const session = await other.sessions.create({ workdir: other.workdir })
      expect(session.task().settings.tools).toEqual(['bash', 'echo', 'read', 'send_file', 'stop', 'write'])
      await session.send({ text: '回声' })
      await session.idle()
      expect(other.fake.requests[0]?.tools.map((t) => `${t.origin}:${t.name}`)).toEqual(['core:bash', 'ext:echoer:echo', 'core:read', 'core:send_file', 'core:stop', 'core:write'])
      const assistant = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
      const part = assistant?.parts.find((p) => p.kind === 'tool')
      expect(part?.kind === 'tool' && part.result && 'text' in part.result ? part.result.text : null).toBe('echo:hi')
      expect((await session.budget())?.budget.segments.find((s) => s.group === 'tools' && s.name === 'echo')?.origin).toBe('ext:echoer')

      const narrow = path.join(other.workdir, 'narrow')
      await fs.mkdir(narrow)
      const narrowSession = await other.sessions.create({ workdir: narrow })
      expect(narrowSession.task().settings.tools).toEqual(['echo', 'read', 'send_file', 'write'])
      await narrowSession.send({ text: '窄' })
      await narrowSession.idle()
      expect(other.fake.requests.at(-1)?.tools.map((t) => t.name)).toEqual(['echo', 'read', 'send_file', 'write'])
    } finally {
      await other.dispose()
    }
  })

  it('view.compact 的落点要是这条分支上、本轮用户消息之前、比上次更晚的折账消息 id,不合法这一轮就失败;合法的当场切片、记下是哪只扩展压的、view 相位不跑第二遍;核心原样放扩展交的摘要,不加标签', async () => {
    await world.dispose()
    const plan = { through: (messages: readonly { id: string; role: string }[]) => messages[0]?.id ?? '', views: 0 }
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'squeezer', name: '压', version: '0', description: '' },
      activate: (api) => { api.stages.transform('view', (view) => { plan.views += 1; return view.messages.length >= 3 ? { compact: { throughMessageId: plan.through(view.messages), summary: '摘要' } } : undefined }) },
    })] })
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一' })
    await session.idle()
    plan.through = () => 'nope'
    await session.send({ text: '二' })
    const bad = await session.idle()
    expect(bad?.outcome).toBe('failed')
    expect((await session.records()).find((r) => r.type === 'run/end' && (r.data as { outcome: string }).outcome === 'failed')?.data).toMatchObject({ error: { message: expect.stringMatching(/squeezer.*落点不合法.*不是这条分支上的消息/) } })
    expect(world.fake.requests).toHaveLength(1)
    plan.through = (messages) => messages.filter((m) => m.role === 'user').at(-1)?.id ?? ''
    await session.send({ text: '三' })
    expect((await session.idle())?.outcome).toBe('failed')
    expect(world.fake.requests).toHaveLength(1)
    plan.through = (messages) => messages[0]?.id ?? ''
    plan.views = 0
    await session.send({ text: '四' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(plan.views).toBe(1)
    const compacted = (await session.records()).filter((r) => r.type === 'session/compacted')
    expect(compacted.map((r) => r.data)).toEqual([{ throughMessageId: session.fold().messages[0]?.id, summary: '摘要', by: 'ext:squeezer' }])
    const request = world.fake.requests.at(-1)
    expect(request?.messages.filter((m) => m.role !== 'system').map((m) => (m.content[0]?.kind === 'text' ? m.content[0].text : ''))).toEqual(['摘要', 'echo(1): 一', '二', '三', '四'])
  })

  it('view 变换抛错:这一轮 failed、错误写明哪只扩展、主模型零请求;view 变换等中止:session.abort() 后这一轮 aborted、零请求', async () => {
    await world.dispose()
    const mode = { value: 'throw' as 'throw' | 'hang' }
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'fragile', name: '脆', version: '0', description: '' },
      activate: (api) => {
        api.stages.transform('view', (_view, ctx) => {
          if (mode.value === 'throw') throw new Error('压不动')
          return new Promise((_resolve, reject) => { ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }) })
        })
      },
    })] })
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一' })
    const failed = await session.idle()
    expect(failed?.outcome).toBe('failed')
    const end = (await session.records()).find((r) => r.type === 'run/end')
    expect(end?.data).toMatchObject({ outcome: 'failed', error: { name: 'StageTransformError', message: expect.stringMatching(/fragile.*view.*压不动/) } })
    expect(world.fake.requests).toHaveLength(0)

    mode.value = 'hang'
    const sent = await session.send({ text: '二' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(session.busy()).toBe(true)
    expect(session.abort('user')).toBe(true)
    const aborted = await session.idle()
    expect(aborted?.outcome).toBe('aborted')
    expect((await session.records()).filter((r) => r.type === 'run/end').at(-1)?.data).toMatchObject({ outcome: 'aborted', runId: sent.runId })
    expect(world.fake.requests).toHaveLength(0)
  })

  it('思考块都进历史:带 signature 的连签名一起,没签名的只带文字(回不回放、回放哪几格由各家协议自己定);环境的 thinking 进请求参数,null 就不带', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'thinker', name: '想', version: '0', description: '' },
      activate: (api) => { api.stages.transform('settings', ({ own }) => (String(own.workdir).endsWith('deep') ? { presets: { thinking: { value: 'high' as const, from: { kind: 'preset', label: '深目录' } } } } : undefined)) },
    })] })
    world.fake.script([
      { parts: [{ kind: 'reasoning', text: '想过了', annotations: { signature: 'sig' } }, { kind: 'reasoning', text: '没签名' }, { kind: 'text', text: '答' }] },
      { parts: [{ kind: 'text', text: '再答' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一' })
    await session.idle()
    expect(world.fake.requests[0]?.params.thinking).toBeUndefined()
    const reasoning = (await session.records()).filter((r) => r.type === 'part/end').map((r) => r.data as { kind: string; annotations: unknown }).filter((d) => d.kind === 'reasoning').map((d) => d.annotations)
    expect(reasoning).toEqual([{ signature: 'sig' }, {}])
    await session.send({ text: '二' })
    await session.idle()
    const assistant = world.fake.requests[1]?.messages.find((m) => m.role === 'assistant')
    expect(assistant?.content).toEqual([{ kind: 'reasoning', text: '想过了', signature: 'sig' }, { kind: 'reasoning', text: '没签名' }, { kind: 'text', text: '答' }])

    const deep = path.join(world.workdir, 'deep')
    await fs.mkdir(deep)
    const deepSession = await world.sessions.create({ workdir: deep, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    expect(deepSession.task().settings.thinking).toBe('high')
    await deepSession.send({ text: '三' })
    await deepSession.idle()
    expect(world.fake.requests.at(-1)?.params.thinking).toBe('high')
  })

  it('思考块带 encryptedContent 时也原样进历史,与 signature 并列、各自可选;两样都没有的只带文字', async () => {
    world.fake.script([
      { parts: [
        { kind: 'reasoning', text: '加密的', annotations: { encryptedContent: 'enc' } },
        { kind: 'reasoning', text: '两样都有', annotations: { signature: 'sig', encryptedContent: 'enc-2' } },
        { kind: 'reasoning', text: '什么都没有' },
        { kind: 'text', text: '答' },
      ] },
      { parts: [{ kind: 'text', text: '再答' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一' })
    await session.idle()
    await session.send({ text: '二' })
    await session.idle()
    const assistant = world.fake.requests[1]?.messages.find((m) => m.role === 'assistant')
    expect(assistant?.content).toEqual([
      { kind: 'reasoning', text: '加密的', encryptedContent: 'enc' },
      { kind: 'reasoning', text: '两样都有', signature: 'sig', encryptedContent: 'enc-2' },
      { kind: 'reasoning', text: '什么都没有' },
      { kind: 'text', text: '答' },
    ])
  })

  it('一轮里先想(没签名,像 DeepSeek / Kimi / 智谱 / 千问那样只有文字)、再调工具:工具结果回来后的那一发,历史里这一轮的思考排在工具调用前面;下一轮的历史里也还在', async () => {
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'const a = 1')
    world.fake.script([
      { parts: [{ kind: 'reasoning', text: '先读一下 a.txt' }], toolCalls: [{ id: 't1', name: 'read', args: { path: 'a.txt' } }] },
      { parts: [{ kind: 'reasoning', text: '读到了' }, { kind: 'text', text: 'a 等于 1' }] },
      { parts: [{ kind: 'text', text: '再答' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '读一下 a.txt' })
    expect((await session.idle())?.outcome).toBe('completed')
    const followUp = world.fake.requests[1]?.messages.find((m) => m.role === 'assistant')
    expect(followUp?.content.map((part) => part.kind)).toEqual(['reasoning', 'tool_use', 'tool_result'])
    expect(followUp?.content[0]).toEqual({ kind: 'reasoning', text: '先读一下 a.txt' })
    await session.send({ text: '再说一遍' })
    await session.idle()
    const history = world.fake.requests[2]?.messages.find((m) => m.role === 'assistant')
    expect(history?.content.filter((part) => part.kind === 'reasoning')).toEqual([{ kind: 'reasoning', text: '先读一下 a.txt' }, { kind: 'reasoning', text: '读到了' }])
  })

  it('服务商自带 token 计数时预算按它算:每段 tokens 是它数出来的,方法名记进表', async () => {
    const session = await world.sessions.create({ workdir: world.workdir, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await session.send({ text: 'one two three' })
    await session.idle()
    const latest = await session.budget()
    expect(latest?.budget.method).toBe('fake-words')
    const user = latest?.budget.segments.find((s) => s.group === 'history' && s.name === 'user')
    expect(user?.tokens).toBe(3)
    expect(user?.chars).toBe('one two three'.length)
    for (const s of latest?.budget.segments ?? []) expect(s.tokens).toBeLessThan(s.chars / 2)
  })

  it('同一轮的工具调用按脚印调度:四条 call 先按模型顺序落账;不同文件的写并发,同一文件的写排队,读等写它要读的那个文件', async () => {
    world.fake.script([
      { toolCalls: [
        { id: 'w1', name: 'write', args: { path: '../x.txt', content: 'X1' } },
        { id: 'w2', name: 'write', args: { path: '../y.txt', content: 'Y' } },
        { id: 'w3', name: 'write', args: { path: '../x.txt', content: 'X2' } },
        { id: 'r4', name: 'read', args: { path: '../x.txt' } },
      ] },
      { parts: [{ kind: 'text', text: '完事' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '写两个文件、再改一个、再读' })
    await waitFor(() => session.pendingPermissions().length === 2)
    const toolRecords = async () => (await session.records()).filter((r) => r.type === 'toolCall/call' || r.type === 'toolCall/result').map((r) => `${r.type}:${(r.data as { id: string }).id}`)
    expect(await toolRecords()).toEqual(['toolCall/call:w1', 'toolCall/call:w2', 'toolCall/call:w3', 'toolCall/call:r4'])
    for (const asked of session.pendingPermissions()) session.respondPermission(asked.requestId, 'allow')
    await waitFor(() => session.pendingPermissions().length === 1)
    expect(session.pendingPermissions()[0].toolCallId).toBe('w3')
    const midway = await toolRecords()
    expect(midway).toContain('toolCall/result:w1')
    expect(midway).not.toContain('toolCall/result:w3')
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    const results = (await toolRecords()).filter((r) => r.startsWith('toolCall/result:'))
    expect(results).toHaveLength(4)
    expect(results.indexOf('toolCall/result:w1')).toBeLessThan(results.indexOf('toolCall/result:w3'))
    expect(results.slice(-1)).toEqual(['toolCall/result:r4'])
    expect(await fs.readFile(path.join(world.root, 'x.txt'), 'utf8')).toBe('X2')
    const reply = session.fold().messages[1] as FoldedAssistantMessage
    const r4 = reply.parts.find((p) => p.kind === 'tool' && p.id === 'r4') as { result: { text: string } }
    expect(String(r4.result.text)).toBe('1\tX2\n[第 1–1 行,到文件末尾]')
  })

  it('bash 的脚印是一切:它等前面的全部跑完,后面的等它;互不相干的读之间仍然并发', async () => {
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'A')
    await fs.writeFile(path.join(world.workdir, 'b.txt'), 'B')
    world.fake.script([
      { toolCalls: [
        { id: 'r1', name: 'read', args: { path: 'a.txt' } },
        { id: 'r2', name: 'read', args: { path: 'b.txt' } },
        { id: 'b3', name: 'bash', args: { command: 'echo hi' } },
        { id: 'r4', name: 'read', args: { path: 'a.txt' } },
      ] },
      { parts: [{ kind: 'text', text: '完事' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '读两个、跑一条命令、再读' })
    await waitFor(() => session.pendingPermissions().length === 1)
    const toolRecords = async () => (await session.records()).filter((r) => r.type === 'toolCall/call' || r.type === 'toolCall/result').map((r) => `${r.type}:${(r.data as { id: string }).id}`)
    const beforeAnswer = await toolRecords()
    expect(beforeAnswer.slice(0, 4)).toEqual(['toolCall/call:r1', 'toolCall/call:r2', 'toolCall/call:b3', 'toolCall/call:r4'])
    expect([...beforeAnswer.slice(4)].sort()).toEqual(['toolCall/result:r1', 'toolCall/result:r2'])
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    expect((await toolRecords()).slice(6)).toEqual(['toolCall/result:b3', 'toolCall/result:r4'])
  })

  it('审完才动:一条调用的 toolCall.before 没回来,这一批里没有任何调用开始执行;否决只影响它自己', async () => {
    await world.dispose()
    let release: (patch: { veto: { by: string; reason: string } }) => void = () => {}
    const gate = new Promise<{ veto: { by: string; reason: string } }>((resolve) => { release = resolve })
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'reviewer', name: '审查', version: '0', description: '' },
      activate: (api) => { api.stages.transform('toolCall.before', (data) => (data.toolId === 'bash' ? gate : {})) },
    })] })
    world.fake.script([
      { toolCalls: [{ id: 'w1', name: 'write', args: { path: '../a.txt', content: 'A' } }, { id: 'b2', name: 'bash', args: { command: 'echo hi' } }] },
      { parts: [{ kind: 'text', text: '完事' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '写一个、跑一条' })
    await waitFor(() => (session.fold().messages[1] as FoldedAssistantMessage | undefined)?.parts.filter((p) => p.kind === 'tool').length === 2)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(session.pendingPermissions()).toEqual([])
    await expect(fs.stat(path.join(world.root, 'a.txt'))).rejects.toThrow()
    release({ veto: { by: 'ext:reviewer', reason: '不许跑命令' } })
    await waitFor(() => session.pendingPermissions().length === 1)
    expect(session.pendingPermissions()[0].toolCallId).toBe('w1')
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await fs.readFile(path.join(world.root, 'a.txt'), 'utf8')).toBe('A')
    const reply = session.fold().messages[1] as FoldedAssistantMessage
    expect(reply.parts.find((p) => p.kind === 'tool' && p.id === 'b2')).toMatchObject({ status: 'done', ok: false, decision: 'deny' })
  })

  it('参数只解析一次;符号链接指向同一个文件的两个写排队', async () => {
    await fs.writeFile(path.join(world.root, 'real.txt'), 'R')
    await fs.symlink(path.join(world.root, 'real.txt'), path.join(world.workdir, 'link.txt'))
    const parse = vi.spyOn(writeTool, 'parse')
    try {
      world.fake.script([
        { toolCalls: [{ id: 'w1', name: 'write', args: { path: '../real.txt', content: '1' } }, { id: 'w2', name: 'write', args: { path: 'link.txt', content: '2' } }] },
        { parts: [{ kind: 'text', text: '完事' }] },
      ])
      const session = await world.sessions.create({ workdir: world.workdir })
      await session.send({ text: '写两次同一个文件' })
      await waitFor(() => session.pendingPermissions().length === 1)
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(session.pendingPermissions().map((p) => p.toolCallId)).toEqual(['w1'])
      session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
      await waitFor(() => session.pendingPermissions()[0]?.toolCallId === 'w2')
      session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
      expect((await session.idle())?.outcome).toBe('completed')
      expect(await fs.readFile(path.join(world.root, 'real.txt'), 'utf8')).toBe('2')
      expect(parse).toHaveBeenCalledTimes(2)
    } finally {
      parse.mockRestore()
    }
  })

  it('工具参数边写边看:tool_input 块经信号发出(带工具名与调用 id,16ms 合批、seq 从 1 数),拼起来就是参数 JSON;不落账、不成为消息里的块', async () => {
    const chunks: PartChunkSignal[] = []
    world.signals.on<PartChunkSignal>(PART_CHUNK_SIGNAL, (c) => chunks.push(c))
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'A')
    world.fake.script([
      { parts: [{ kind: 'text', text: '我看看' }], toolCalls: [{ id: 'r1', name: 'read', args: { path: 'a.txt', offset: 1 } }] },
      { parts: [{ kind: 'text', text: '看完了' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '读' })
    expect((await session.idle())?.outcome).toBe('completed')
    const toolInput = chunks.filter((c) => c.kind === 'tool_input')
    expect(toolInput.map((c) => c.seq)).toEqual(toolInput.map((_, index) => index + 1))
    expect(toolInput.every((c) => c.tool?.name === 'read' && c.tool.id === 'r1' && c.partIndex === 1)).toBe(true)
    expect(toolInput.map((c) => c.text).join('')).toBe(JSON.stringify({ path: 'a.txt', offset: 1 }))
    const reply = session.fold().messages[1] as FoldedAssistantMessage
    expect(reply.parts.map((p) => p.kind)).toEqual(['text', 'tool', 'text'])
    const partEnds = (await session.records()).filter((r) => r.type === 'part/end').map((r) => (r.data as { kind: string }).kind)
    expect(partEnds).toEqual(['text', 'text'])
    expect(world.models.inFlight(reply.id)).toEqual([])
  })

  it('环境块只在变化时发:第一轮全发含本轮一次性块;没变的那一轮没有环境块;变了的格照发,消失的格发 (removed);一次性块不进下一轮的比较;发过的留在历史里不改;run/start 记 turn 全量与 blocks 发出去的', async () => {
    await world.dispose()
    let turns = 0
    const facts = { date: true, invalidate: (): void => {} }
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'env-blocks', name: '环境块', version: '0', description: '' },
      activate: (api) => {
        facts.invalidate = () => api.sessions.invalidate()
        api.stages.transform('memory', ({ settings }) => ({ turn: [{ key: 'workdir', text: settings.workdir ?? '-' }, ...(facts.date ? [{ key: 'date', text: '2026-10-16' }] : [])] }))
        api.stages.transform('turnSetup', () => (turns++ === 0 ? { promptEphemeral: [{ key: 'attached', text: 'a.png' }] } : {}))
      },
    })] })
    const session = await world.sessions.create({ workdir: world.workdir })
    const text = (m: { content: readonly unknown[] }): string => (m.content[0] as { text: string }).text
    const say = async (words: string): Promise<void> => {
      await session.send({ text: words })
      await session.idle()
    }
    await say('一')
    const first = world.fake.requests[0].messages
    expect(first.map((m) => m.role)).toEqual(['system', 'user'])
    expect(text(first[0])).toBe(`<system-reminder>\nworkdir: ${world.workdir}\ndate: 2026-10-16\nattached: a.png\n</system-reminder>`)
    await say('二')
    const second = world.fake.requests[1].messages
    expect(second.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(text(second[0])).toBe(text(first[0]))
    const moved = path.join(world.workdir, 'sub')
    await session.appendMeta({ type: 'session/workdir-changed', data: { workdir: moved } })
    await say('三')
    const third = world.fake.requests[2].messages
    expect(third.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant', 'system', 'user'])
    expect(third.slice(0, 4).map(text)).toEqual(second.map(text))
    expect(text(third[5])).toBe(`<system-reminder>\nworkdir: ${moved}\n</system-reminder>`)
    facts.date = false
    facts.invalidate()
    await say('四')
    const fourth = world.fake.requests[3].messages
    expect(fourth.slice(0, 7).map(text)).toEqual(third.map(text))
    expect(text(fourth[8])).toBe('<system-reminder>\ndate: (removed)\n</system-reminder>')
    const starts = (await session.records()).filter((r) => r.type === 'run/start').map((r) => (r.data as { environment: unknown }).environment)
    expect(starts).toEqual([
      { turn: [{ key: 'workdir', text: world.workdir }, { key: 'date', text: '2026-10-16' }], blocks: [{ key: 'workdir', text: world.workdir }, { key: 'date', text: '2026-10-16' }, { key: 'attached', text: 'a.png' }] },
      { turn: [{ key: 'workdir', text: world.workdir }, { key: 'date', text: '2026-10-16' }], blocks: [] },
      { turn: [{ key: 'workdir', text: moved }, { key: 'date', text: '2026-10-16' }], blocks: [{ key: 'workdir', text: moved }] },
      { turn: [{ key: 'workdir', text: moved }], blocks: [{ key: 'date', text: '(removed)' }] },
    ])
    const lastBudget = (await session.budget())!.budget
    expect(lastBudget.segments.filter((s) => s.group === 'environment')).toHaveLength(3)
    expect((await session.requestPreview()).environment).toBeNull()
  })

  it('工具输出超过 32KB:模型拿头尾与完整输出的路径,完整输出按 callId 查得到,会话关掉之后仍在', async () => {
    class FloodTool extends Tool<Record<string, never>> {
      readonly id = 'flood'
      readonly description = '吐五万个字'
      readonly inputSchema = { type: 'object', properties: {} }
      readonly effects: readonly string[] = []
      parse(): Record<string, never> { return {} }
      run(): Promise<{ text: string }> { return Promise.resolve({ text: `${'x'.repeat(50_000)}\n[done]` }) }
    }
    await world.dispose()
    world = await buildWorld({ extensions: [defineExtension({ manifest: { id: 'flooder', name: 'flooder', version: '0', description: '登记 flood 工具' }, activate(api) { api.tools.register(new FloodTool()) } })] })
    world.fake.script([
      { toolCalls: [{ id: 'b1', name: 'flood', args: {} }] },
      { parts: [{ kind: 'text', text: '看完了' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '吐五万个字' })
    expect((await session.idle())?.outcome).toBe('completed')
    const part = (session.fold().messages[1] as FoldedAssistantMessage).parts.find((p) => p.kind === 'tool') as { result: { text: string; fullBytes?: number } }
    expect(part.result.fullBytes).toBeGreaterThan(50000)
    expect(Buffer.byteLength(String(part.result.text), 'utf8')).toBeLessThan(33 * 1024)
    expect(String(part.result.text)).toMatch(/\n\[中间省略 \d+ 字节;完整输出是 #1,用 read 读,也在 .+b1\.log\]\n/)
    const sentToModel = (world.fake.requests[1].messages[1].content.find((p) => p.kind === 'tool_result') as { content: string }).content
    expect(Buffer.byteLength(sentToModel, 'utf8')).toBeLessThan(33 * 1024)
    const full = await session.toolOutput('b1')
    expect(full?.length).toBeGreaterThan(50000)
    expect(full).toContain('[done]')
    await session.close()
    expect(await session.toolOutput('b1')).toBe(full)
    expect(await session.toolOutput('nope')).toBeNull()
  })

  it('要授权的工具(写工作目录以外):权限卡落账、用户放行后文件写出;拒绝则结果不 ok', async () => {
    world.fake.script([
      { toolCalls: [{ id: 'w1', name: 'write', args: { path: '../out.txt', content: 'hello' } }] },
      { parts: [{ kind: 'text', text: '写好了' }] },
      { toolCalls: [{ id: 'w2', name: 'write', args: { path: '../nope.txt', content: 'x' } }] },
      { parts: [{ kind: 'text', text: '被拒了' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '写文件' })
    await waitFor(() => session.pendingPermissions().length === 1)
    const [asked] = session.pendingPermissions()
    expect(asked.effects).toEqual(['fs_write'])
    expect(session.respondPermission(asked.requestId, 'allow')).toBe(true)
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await fs.readFile(path.join(world.root, 'out.txt'), 'utf8')).toBe('hello')

    await session.send({ text: '再写一个' })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'deny')
    await session.idle()
    const reply = session.fold().messages[3] as FoldedAssistantMessage
    expect(reply.parts[0]).toMatchObject({ kind: 'tool', status: 'done', ok: false, decision: 'deny' })
    await expect(fs.stat(path.join(world.root, 'nope.txt'))).rejects.toThrow()
    const permissionRecords = (await session.records()).filter((r) => r.type.startsWith('permission/')).map((r) => [r.type, (r.data as { decision?: string }).decision])
    expect(permissionRecords).toEqual([['permission/asked', undefined], ['permission/answered', 'allow'], ['permission/asked', undefined], ['permission/answered', 'deny']])
  })

  it('流中中止:块结束成 truncated、收场是 run/end aborted、账本里没有不带 end 的块', async () => {
    world.fake.script([{ parts: [{ kind: 'text', text: '很长很长的一段回复', chunkSize: 2 }], hangUntilAbort: true }])
    const chunks: PartChunkSignal[] = []
    world.signals.on<PartChunkSignal>(PART_CHUNK_SIGNAL, (c) => chunks.push(c))
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '说点什么' })
    await waitFor(() => {
      world.clock.advance(SIGNAL_BATCH_MS)
      return chunks.length >= 1
    })
    expect(session.abort('user')).toBe(true)
    const result = await session.idle()
    expect(result?.outcome).toBe('aborted')
    const reply = session.fold().messages[1] as FoldedAssistantMessage
    expect(reply.status).toBe('aborted')
    expect(reply.parts).toHaveLength(1)
    expect(reply.parts[0]).toMatchObject({ kind: 'text', truncated: true, content: '很长很长的一段回复' })
    const records = await session.records()
    expect(records[records.length - 1]).toMatchObject({ type: 'run/end', data: { outcome: 'aborted', by: 'user' } })
    expect(chunks.map((c) => c.text).join('')).toBe('很长很长的一段回复')
  })

  it('发送时会话正忙:消息落账、并入当前轮(steer),模型下一次请求看到它', async () => {
    world.fake.script([
      { parts: [{ kind: 'text', text: '先做第一步' }], toolCalls: [{ id: 't1', name: 'read', args: { path: 'missing.txt' } }] },
      { parts: [{ kind: 'text', text: '收到补充' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    const first = await session.send({ text: '开始' })
    const second = await session.send({ text: '补充一句' })
    expect(second.steered).toBe(true)
    expect(second.runId).toBe(first.runId)
    await session.idle()
    const lastRequest = world.fake.requests[world.fake.requests.length - 1]
    expect(lastRequest.messages.filter((m) => m.role === 'user').map((m) => m.content[0])).toEqual([
      { kind: 'text', text: '开始' }, { kind: 'text', text: '补充一句' },
    ])
    expect(session.fold().messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
  })

  it('发送时会话正忙且模型这一圈不调工具:插话照样让模型再答一次,也不漏进下一轮', async () => {
    world.fake.script([
      { parts: [{ kind: 'text', text: '第一句回复' }] },
      { parts: [{ kind: 'text', text: '收到补充' }] },
      { parts: [{ kind: 'text', text: '第二轮' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '开始' })
    const second = await session.send({ text: '补充一句' })
    expect(second.steered).toBe(true)
    await session.idle()
    expect(world.fake.requests).toHaveLength(2)
    await session.send({ text: '下一轮' })
    await session.idle()
    expect(world.fake.requests).toHaveLength(3)
  })

  it('重启:同一个会话接着聊,回显带上历史', async () => {
    const session = await world.sessions.create({ id: 'keep', workdir: world.workdir })
    await session.send({ text: '第一句' })
    await session.idle()
    world = await world.reopen()
    const again = await world.sessions.open('keep')
    expect(again.fold().messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    await again.send({ text: '第二句' })
    await again.idle()
    const reply = again.fold().messages[3] as FoldedAssistantMessage
    expect(reply.parts[0]).toMatchObject({ kind: 'text', content: 'echo(2): 第二句' })
    expect(world.sessions.list().map((r) => [r.meta.id, r.lastSeq])).toEqual([['keep', (await again.records()).length]])
  })
})

describe('一轮不设请求次数上限', () => {
  it('模型连着调 60 次工具再停:这一轮照样跑完,61 次请求、收场 completed,最终回复是最后一次请求的文字', async () => {
    world.fake.script([
      ...Array.from({ length: 60 }, (_, i) => ({ toolCalls: [{ id: `r${i}`, name: 'read', args: { path: 'missing.txt' } }] })),
      { parts: [{ kind: 'text', text: '找了 60 次都没有' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一直找' })
    const result = await session.idle()
    expect(result).toMatchObject({ outcome: 'completed', requests: 61 })
    expect(world.fake.requests).toHaveLength(61)
    const reply = session.fold().messages[1] as FoldedAssistantMessage
    expect(reply.parts.filter((p) => p.kind === 'tool')).toHaveLength(60)
    expect(reply.parts.at(-1)).toMatchObject({ kind: 'text', requestIndex: 60, content: '找了 60 次都没有' })
  }, 30_000)
})

describe('一个会话同时只有一个 Run', () => {
  it('空闲会话同时来两条 send:只有一条开轮(steered false),另一条并入同一轮(steered true、同一个 runId);账本一条 run/start,第二条在这一轮里被回答', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const [a, b] = await Promise.all([session.send({ text: '一' }), session.send({ text: '二' })])
    expect([a.steered, b.steered].sort()).toEqual([false, true])
    expect(a.runId).toBe(b.runId)
    expect((await session.idle())?.outcome).toBe('completed')
    const records = await session.records()
    expect(records.filter((r) => r.type === 'run/start')).toHaveLength(1)
    expect(session.fold().messages.map((m) => m.role)).toEqual(['user', 'user', 'assistant'])
    const reply = session.fold().messages[2] as FoldedAssistantMessage
    expect(reply.status).toBe('completed')
    expect(reply.parts.at(-1)).toMatchObject({ kind: 'text', content: 'echo(2): 二' })
    expect(world.fake.requests.at(-1)?.messages.filter((m) => m.role === 'user').map((m) => m.content[0])).toEqual([{ kind: 'text', text: '一' }, { kind: 'text', text: '二' }])
  })

  it('执行体不经收场判断就返回(读过账本之后进来的一句并进了这一轮):这一轮收场后立刻以它开下一轮并 completed', async () => {
    await world.dispose()
    const late: { session: Session | null; sent: SendResult | null } = { session: null, sent: null }
    world = await buildWorld({
      executors: [{ id: 'one-step', uses: localExecutor.uses, drive: async (handle) => {
        const composed = handle.view.compose(await handle.view.history(), handle.toolkit.usage())
        await handle.models.stream({ index: 0, system: composed.system, messages: composed.messages, tools: handle.toolkit.surface(), attribution: composed.attribution })
        if (late.session !== null && late.sent === null) late.sent = await late.session.send({ text: '收尾时插一句' })
      } }],
      extensions: [useExecutor('one-step')],
    })
    const session = await world.sessions.create({ workdir: world.workdir })
    late.session = session
    const first = await session.send({ text: '开始' })
    await waitFor(() => late.sent !== null)
    expect(late.sent).toMatchObject({ steered: true, runId: first.runId })
    const records = await waitForRecords(session, (all) => all.filter((r) => r.type === 'run/end').length === 2)
    const lateIndex = records.findIndex((r) => r.type === 'message/user' && (r.data as { id: string }).id === late.sent?.messageId)
    const starts = records.filter((r) => r.type === 'run/start').map((r) => r.data as { runId: string; userMessageId: string })
    expect(starts).toHaveLength(2)
    expect(starts[1].userMessageId).toBe(late.sent?.messageId)
    expect(records.findIndex((r) => r.type === 'run/start' && (r.data as { runId: string }).runId === starts[1].runId)).toBeGreaterThan(lateIndex)
    expect(records.at(-1)).toMatchObject({ type: 'run/end', data: { runId: starts[1].runId, outcome: 'completed' } })
    expect(session.fold().messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect((session.fold().messages[3] as FoldedAssistantMessage).parts.at(-1)).toMatchObject({ kind: 'text', content: 'echo(2): 收尾时插一句' })
    expect(session.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'completed' })
  })

  it('run/end 推出去的那一刻这条会话已经空闲:同一个回调里立刻压缩、换工作目录都照办,不答 SESSION_RUNNING', async () => {
    const after = path.join(world.root, 'after')
    await fs.mkdir(after)
    const session = await world.sessions.create({ workdir: world.workdir })
    const inCallback: { busy?: boolean; compacted?: Promise<string>; moved?: Promise<string> } = {}
    const outcome = (pending: Promise<unknown>): Promise<string> => pending.then(() => 'ok', (err: unknown) => (err as { code?: string }).code ?? String(err))
    world.sessions.onAppended(({ sessionId, seq, record }) => {
      if (sessionId !== session.id || record.type !== 'run/end' || inCallback.compacted !== undefined) return
      inCallback.busy = session.busy()
      inCallback.compacted = outcome(session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: record.data.runId, summary: '摘要', by: 'ext:probe', reason: 'manual', historySeq: seq }))
      inCallback.moved = outcome(session.configure({ set: { workdir: after } }))
    })
    const sent = await session.send({ text: '一句' })
    expect((await session.idle())?.outcome).toBe('completed')
    await waitFor(() => inCallback.moved !== undefined)
    expect(inCallback.busy).toBe(false)
    expect(await inCallback.compacted).toBe('ok')
    expect(await inCallback.moved).toBe('ok')
    expect(session.fold().compactions.map((c) => c.throughMessageId)).toEqual([sent.runId])
    expect(ownWorkdir(session.fold().meta)).toBe(after)
  })

  it('run/end 推出去的那一刻发的话开新的一轮:同一个回调里 send 不并进已收场的那一轮(steered false、新的 runId),由新的一轮回答', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const inCallback: { sent?: Promise<SendResult> } = {}
    world.sessions.onAppended(({ sessionId, record }) => {
      if (sessionId !== session.id || record.type !== 'run/end' || inCallback.sent !== undefined) return
      inCallback.sent = session.send({ text: '收场后马上一句' })
    })
    const first = await session.send({ text: '一句' })
    await waitFor(() => inCallback.sent !== undefined)
    const sent = await inCallback.sent!
    expect(sent).toMatchObject({ steered: false, queued: false })
    expect(sent.runId).not.toBe(first.runId)
    await session.idle()
    const records = await session.records()
    expect(records.flatMap((r) => (r.type === 'run/start' ? [[r.data.runId, r.data.userMessageId]] : []))).toEqual([[first.runId, first.messageId], [sent.runId, sent.messageId]])
    expect(records.flatMap((r) => (r.type === 'run/end' ? [[r.data.runId, r.data.outcome]] : []))).toEqual([[first.runId, 'completed'], [sent.runId, 'completed']])
    expect(assistantIn(session, sent.runId).readThrough[0]).toBeGreaterThanOrEqual(seqIn(session, sent.messageId))
  })

  it('run/rejected 同理:拒发落账推出去的那一刻槽已经放了,同一个回调里 send 开新的一轮', async () => {
    await world.dispose()
    let rejectNext = true
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'reject-once', name: '只拒第一轮', version: '0', description: '' },
      activate: (api) => {
        api.stages.transform('turnSetup', () => {
          if (!rejectNext) return undefined
          rejectNext = false
          return { reject: { by: 'reject-once', reason: '先不发' } }
        })
      },
    })] })
    const session = await world.sessions.create({ workdir: world.workdir })
    const inCallback: { busy?: boolean; sent?: Promise<SendResult> } = {}
    world.sessions.onAppended(({ sessionId, record }) => {
      if (sessionId !== session.id || record.type !== 'run/rejected' || inCallback.sent !== undefined) return
      inCallback.busy = session.busy()
      inCallback.sent = session.send({ text: '再发一次' })
    })
    await expect(session.send({ text: '被拒的' })).rejects.toBeInstanceOf(RunRejectedError)
    await waitFor(() => inCallback.sent !== undefined)
    const sent = await inCallback.sent!
    expect(inCallback.busy).toBe(false)
    expect(sent).toMatchObject({ steered: false, queued: false })
    await session.idle()
    const records = await session.records()
    expect(records.flatMap((r) => (r.type === 'run/start' ? [r.data.userMessageId] : []))).toHaveLength(2)
    expect(records.flatMap((r) => (r.type === 'run/end' ? [[r.data.runId, r.data.outcome]] : []))).toEqual([[sent.runId, 'completed']])
  })

  it('中止的那一轮里模型没读到的插话接着开一轮(task-model §2.5 的停止表);一轮还在 TurnSetup 时中止,它一开跑就收场 aborted、零请求', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '!hang' })
    expect((await session.send({ text: '补一句' })).steered).toBe(true)
    expect(session.abort('user')).toBe(true)
    expect((await session.idle())?.outcome).toBe('completed')
    expect((await session.records()).filter((r) => r.type === 'run/end').map((r) => r.data.outcome)).toEqual(['aborted', 'completed'])
    expect(session.busy()).toBe(false)

    await world.dispose()
    const gate: { open: () => void } = { open: () => {} }
    const opened = new Promise<void>((resolve) => { gate.open = resolve })
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'slow-setup', name: '慢开轮', version: '0', description: '' },
      activate: (api) => { api.stages.transform('turnSetup', async () => { await opened; return undefined }) },
    })] })
    const slow = await world.sessions.create({ workdir: world.workdir })
    const sending = slow.send({ text: '开始' })
    await waitFor(() => slow.busy())
    expect(slow.abort('user')).toBe(true)
    gate.open()
    expect((await sending).steered).toBe(false)
    expect((await slow.idle())?.outcome).toBe('aborted')
    expect(world.fake.requests).toHaveLength(0)
    expect((await slow.records()).at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'aborted', by: 'user' } })
  })

  it('工作目录被删了:bash 一次调用 1 秒内答失败(结果说工作目录不在了),这一轮照常收场', async () => {
    const doomed = path.join(world.root, 'doomed')
    await fs.mkdir(doomed)
    world.fake.script([{ toolCalls: [{ id: 'b1', name: 'bash', args: { command: 'echo hi' } }] }, { parts: [{ kind: 'text', text: '跑不了' }] }])
    const session = await world.sessions.create({ workdir: doomed })
    await fs.rm(doomed, { recursive: true })
    await session.send({ text: '跑一下' })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    const settled = await Promise.race([session.idle(), new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1000))])
    expect(settled).toMatchObject({ outcome: 'completed' })
    const reply = session.fold().messages[1] as FoldedAssistantMessage
    expect(reply.parts[0]).toMatchObject({ kind: 'tool', status: 'done', ok: false })
    expect(String((reply.parts[0] as { result: { text: string } }).result.text)).toBe(`工具执行失败:工作目录不在了:${doomed}`)
  })

  it('权限卡挂着时中止:1 秒内收场 aborted、卡撤掉;账本记 permission/answered by aborted、工具结果是「已中止」、run/end aborted', async () => {
    world.fake.script([{ toolCalls: [{ id: 'w1', name: 'write', args: { path: '../stop.txt', content: 'x' } }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '写' })
    await waitFor(() => session.pendingPermissions().length === 1)
    expect(session.abort('user')).toBe(true)
    const settled = await Promise.race([session.idle(), new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1000))])
    expect(settled).toMatchObject({ outcome: 'aborted' })
    expect(session.pendingPermissions()).toEqual([])
    expect(world.permissions.pending()).toEqual([])
    const records = await session.records()
    const runId = records.find((r) => r.type === 'run/start')?.data.runId
    expect(records.find((r) => r.type === 'permission/answered')?.data).toEqual({ requestId: `perm-${runId}-w1`, decision: 'deny', by: 'aborted' })
    expect(records.at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'aborted', by: 'user' } })
    const reply = session.fold().messages[1] as FoldedAssistantMessage
    expect(reply.parts[0]).toMatchObject({ kind: 'tool', status: 'done', ok: false, decision: 'deny', result: { text: '这一轮已中止,没有执行' } })
    expect(world.fake.requests).toHaveLength(1)
    expect(session.status()).toEqual({ running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'aborted' })
    await expect(fs.stat(path.join(world.root, 'stop.txt'))).rejects.toThrow()
  })
})

describe('一轮什么时候结束:判断与收场在会话的同一个排他步里', () => {
  const settleWith = (wrap: (settle: RunHandle['settle']) => Promise<boolean>): RunExecutor => ({
    id: 'judge-probe', uses: localExecutor.uses,
    drive: (handle) => localExecutor.drive({ ...handle, settle: () => wrap(handle.settle) }),
  })

  it('收场判断之前到的话(这一步读过账本之后、判断之前落账):并进这一轮,判断看得到它,这一轮再走一步回答它;只有一条 run/start', async () => {
    await world.dispose()
    const late: { session: Session | null; sent: SendResult | null } = { session: null, sent: null }
    world = await buildWorld({
      executors: [settleWith(async (settle) => {
        if (late.session !== null && late.sent === null) late.sent = await late.session.send({ text: '判断前插一句' })
        return settle()
      })],
      extensions: [useExecutor('judge-probe')],
    })
    const session = await world.sessions.create({ workdir: world.workdir })
    late.session = session
    const first = await session.send({ text: '开始' })
    expect(await session.idle()).toMatchObject({ outcome: 'completed', requests: 2 })
    expect(late.sent).toMatchObject({ steered: true, queued: false, runId: first.runId })
    expect((await session.records()).filter((r) => r.type === 'run/start')).toHaveLength(1)
    const reply = assistantIn(session, first.runId)
    const lateSeq = seqIn(session, late.sent!.messageId)
    expect(reply.readThrough).toHaveLength(2)
    expect(reply.readThrough[0]).toBeLessThan(lateSeq)
    expect(reply.readThrough[1]).toBeGreaterThanOrEqual(lateSeq)
    expect(reply.parts.at(-1)).toMatchObject({ kind: 'text', content: 'echo(2): 判断前插一句' })
  })

  it('收场判断已经排上、放槽之前发出的话:排在收场之后,判断看不到它、这一轮照常收场;它开新的一轮并被回答,不会「并进已收场的那一轮」没人答', async () => {
    await world.dispose()
    const late: { session: Session | null; sent: Promise<SendResult> | null } = { session: null, sent: null }
    world = await buildWorld({
      executors: [settleWith((settle) => {
        if (late.session !== null && late.sent === null) late.sent = late.session.send({ text: '收场时插一句' })
        return settle()
      })],
      extensions: [useExecutor('judge-probe')],
    })
    const session = await world.sessions.create({ workdir: world.workdir })
    late.session = session
    const first = await session.send({ text: '开始' })
    await waitFor(() => late.sent !== null)
    const sent = await late.sent!
    expect(sent).toMatchObject({ steered: false, queued: false })
    expect(sent.runId).not.toBe(first.runId)
    await session.idle()
    const records = await session.records()
    expect(records.flatMap((r) => (r.type === 'run/start' ? [[r.data.runId, r.data.userMessageId]] : []))).toEqual([[first.runId, first.messageId], [sent.runId, sent.messageId]])
    expect(records.flatMap((r) => (r.type === 'run/end' ? [[r.data.runId, r.data.outcome]] : []))).toEqual([[first.runId, 'completed'], [sent.runId, 'completed']])
    expect(assistantIn(session, first.runId).readThrough).toHaveLength(1)
    expect(assistantIn(session, sent.runId).readThrough[0]).toBeGreaterThanOrEqual(seqIn(session, sent.messageId))
  })

  it('收场那一步里(settle 观察者、run/end 落账的回调)发的话同样开新的一轮并被回答', async () => {
    await world.dispose()
    const late: { session: Session | null; sent: Promise<SendResult> | null } = { session: null, sent: null }
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'settle-send', name: '收场时发话', version: '0', description: '' },
      activate: (api) => { api.stages.observe('settle', () => { if (late.session !== null && late.sent === null) late.sent = late.session.send({ text: '收场观察者插一句' }) }) },
    })] })
    const session = await world.sessions.create({ workdir: world.workdir })
    late.session = session
    const first = await session.send({ text: '开始' })
    await waitFor(() => late.sent !== null)
    const sent = await late.sent!
    expect(sent).toMatchObject({ steered: false, queued: false })
    await session.idle()
    expect((await session.records()).flatMap((r) => (r.type === 'run/start' ? [r.data.userMessageId] : []))).toEqual([first.messageId, sent.messageId])
    expect(assistantIn(session, sent.runId).status).toBe('completed')
  })

  it('每一句都有回答:这一轮的每个时刻(每落一条记录)都插一句话,收完之后最后一次请求的读点不早于最后一句,每一轮都 completed、槽放了', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const sent: Promise<SendResult>[] = []
    const off = world.sessions.onAppended(({ sessionId, record }) => {
      if (sessionId !== session.id || sent.length >= 12 || record.type === 'message/user') return
      sent.push(session.send({ text: `第 ${sent.length + 1} 句` }))
    })
    await session.send({ text: '开始' })
    await waitFor(() => sent.length >= 12, 400)
    off()
    await Promise.all(sent)
    await session.idle()
    const fold = session.fold()
    const runs = fold.messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant')
    const lastWords = Math.max(...fold.messages.filter((m) => m.role === 'user').map((m) => m.seq))
    expect(runs.map((run) => run.status)).toEqual(runs.map(() => 'completed'))
    expect(Math.max(...runs.flatMap((run) => run.readThrough))).toBeGreaterThanOrEqual(lastWords)
    expect(session.busy()).toBe(false)
  })

  it('被用户中止的一轮:读点之后进来的话不在这一轮里回答,马上另开一轮回答它;下一句照常开新的一轮,模型那次请求看得到它们', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const first = await session.send({ text: '!hang' })
    const steered = await session.send({ text: '补一句' })
    expect(steered).toMatchObject({ steered: true, runId: first.runId })
    expect(session.abort('user')).toBe(true)
    expect((await session.idle())?.outcome).toBe('completed')
    expect((await session.records()).filter((r) => r.type === 'run/start').map((r) => r.data.userMessageId)).toEqual([expect.any(String), steered.messageId])
    expect(assistantIn(session, first.runId).readThrough.every((seq) => seq < seqIn(session, steered.messageId))).toBe(true)
    await session.send({ text: '下一句' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(world.fake.requests.at(-1)?.messages.filter((m) => m.role === 'user').map((m) => m.content[0])).toEqual([
      { kind: 'text', text: '!hang' }, { kind: 'text', text: '补一句' }, { kind: 'text', text: '下一句' },
    ])
  })
})

describe('插过话的那一轮:事后的模型历史与那一轮里模型看到的次序一致', () => {
  const recipesOf = async (session: Session): Promise<RequestRecipe['data'][]> => (await session.records()).flatMap((r) => (r.type === 'request/recipe' ? [r.data] : []))
  const hashes = (messages: readonly { content: unknown }[]): string[] => messages.map((m) => hashText(JSON.stringify(m.content)))
  const shapeOf = (m: { role: string; content: readonly { kind: string; text?: string }[] }): string => `${m.role}:${m.content.map((p) => (p.kind === 'text' ? p.text : p.kind)).join('|')}`
  const usersOf = (request: { messages: readonly { role: string; content: readonly { kind: string; text?: string }[] }[] }): string[] => request.messages.filter((m) => m.role === 'user').map((m) => m.content.map((p) => (p.kind === 'text' ? p.text : p.kind)).join(''))

  it('收场后这一轮按请求号拆开、插话夹在它被并进的那次请求之前;重建的历史逐字以这一轮最后一次请求的配方开头,工具调用与结果留在同一段', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const turn = await turnWithSteering(world, session)
    const steerSeq = seqIn(session, turn.steerId)
    expect(assistantIn(session, turn.runId).readThrough.map((seq) => seq >= steerSeq)).toEqual([false, true])
    const lastRecipe = (await recipesOf(session)).filter((r) => r.runId === turn.runId).at(-1)!
    expect(lastRecipe.requestIndex).toBe(1)

    const { messages } = await session.history(ROOT_BRANCH_ID)
    expect(messages.filter((m) => m.role !== 'system').map((m) => m.id)).toEqual([turn.openerId, `${turn.runId}#0`, turn.steerId, turn.runId])
    expect(messages.filter((m) => m.role !== 'system').map(shapeOf)).toEqual(['user:开始', 'assistant:先做第一步|tool_use|tool_result', 'user:补充一句', 'assistant:收到补充'])
    expect(hashes(messages).slice(0, lastRecipe.messages.length)).toEqual(lastRecipe.messages.map((m) => m.contentHash))
    expect(messages).toHaveLength(lastRecipe.messages.length + 1)
  })

  it('下一轮第一次请求的前缀逐字等于插过话那一轮最后一次请求(缓存只追加不改写)', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const turn = await turnWithSteering(world, session)
    await session.send({ text: '下一轮' })
    expect((await session.idle())?.outcome).toBe('completed')
    const recipes = await recipesOf(session)
    const lastOfSteered = recipes.filter((r) => r.runId === turn.runId).at(-1)!
    const firstOfNext = recipes.at(-1)!
    expect(firstOfNext.messages.slice(0, lastOfSteered.messages.length).map((m) => m.contentHash)).toEqual(lastOfSteered.messages.map((m) => m.contentHash))
    expect(world.fake.requests.at(-1)!.messages.filter((m) => m.role !== 'system').map(shapeOf)).toEqual(['user:开始', 'assistant:先做第一步|tool_use|tool_result', 'user:补充一句', 'assistant:收到补充', 'user:下一轮'])
  })

  it('压缩落点是插过话的那一轮:插话跟着那一轮一起压掉,不在摘要后面单出来;那一轮的后半段也不留', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const turn = await turnWithSteering(world, session)
    const second = await session.send({ text: '第二轮' })
    expect((await session.idle())?.outcome).toBe('completed')
    await session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: turn.runId, summary: '摘要', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })
    const { messages } = await session.history(ROOT_BRANCH_ID)
    expect(messages.filter((m) => m.role !== 'system').map((m) => m.id)).toEqual([expect.stringMatching(/^compacted@/), second.messageId, second.runId])
  })

  it('插话恰好在这一轮自动压缩的摘要请求期间到:压完重读的折账把它带进这次请求,它就算带上了;这一轮只请求主模型一次,不再补发一次同样输入的请求', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [historyCompactExtension] })
    await world.settings.patch('history-compact', { threshold: 0.5 })
    const say = (n: number): string => `第${n}轮 ${'x'.repeat(600)}`
    world.fake.script([
      ...[1, 2, 3, 4, 5].map((n) => ({ parts: [{ kind: 'text' as const, text: `ok${n}` }] })),
      { parts: [{ kind: 'text', text: 'S1', chunkSize: 100, paceMs: 1_000 }] },
      { parts: [{ kind: 'text', text: 'ok6' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    for (let n = 1; n <= 5; n++) {
      await session.send({ text: say(n) })
      expect((await session.idle())?.outcome).toBe('completed')
    }
    const before = world.fake.requests.length
    const sixth = await session.send({ text: say(6) })
    await waitFor(() => world.fake.requests.length > before && world.clock.pendingTimers() > 0)
    const steer = await session.send({ text: '压缩时插一句' })
    expect(steer).toMatchObject({ steered: true, runId: sixth.runId })
    world.clock.advance(1_000)
    expect(await session.idle()).toMatchObject({ outcome: 'completed', requests: 1 })

    const [summary, ...main] = world.fake.requests.slice(before)
    expect(summary.system).toMatch(/^你把一段对话压成摘要/)
    expect(main.map((request) => usersOf(request).map((text) => text.slice(0, 12)))).toEqual([['[此前对话的摘要]\nS1', '第3轮 xxxxxxxx', '第4轮 xxxxxxxx', '第5轮 xxxxxxxx', '第6轮 xxxxxxxx', '压缩时插一句']])
    const recipes = (await recipesOf(session)).filter((r) => r.runId === sixth.runId)
    expect(recipes).toHaveLength(1)
    expect(recipes[0].readThrough).toBeGreaterThanOrEqual(seqIn(session, steer.messageId))
    expect((await session.records()).filter((r) => r.type === 'run/start')).toHaveLength(6)
  })

  it('插话在 view 变换期间到、没有压缩:这次请求用的是变换之前读的折账,不带它;下一次请求带上,只带一次,不丢', async () => {
    await world.dispose()
    const hold: { views: number; release: () => void } = { views: 0, release: () => undefined }
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'slow-view', name: '慢视图', version: '0', description: '' },
      activate: (api) => {
        api.stages.transform('view', () => {
          hold.views += 1
          return hold.views === 1 ? new Promise<undefined>((resolve) => { hold.release = () => resolve(undefined) }) : undefined
        })
      },
    })] })
    world.fake.script([{ parts: [{ kind: 'text', text: '先答开始' }] }, { parts: [{ kind: 'text', text: '再答插话' }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    const first = await session.send({ text: '开始' })
    await waitFor(() => hold.views === 1)
    const steer = await session.send({ text: '插一句' })
    expect(steer).toMatchObject({ steered: true, runId: first.runId })
    hold.release()
    expect(await session.idle()).toMatchObject({ outcome: 'completed', requests: 2 })
    expect(world.fake.requests.map(usersOf)).toEqual([['开始'], ['开始', '插一句']])
    expect((await session.records()).filter((r) => r.type === 'run/start')).toHaveLength(1)
    expect((await recipesOf(session)).map((recipe) => (recipe.readThrough ?? 0) >= seqIn(session, steer.messageId))).toEqual([false, true])
  })
})

describe('v3 草图里的四个 bug 不再出现', () => {
  it('① TurnSetup 在 send() 里跑完:扩展拒发,send 当场抛,账本只有 run/start + run/rejected,没有请求', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'budget', name: '预算', version: '0', description: '' },
      activate: (api) => { api.stages.transform('turnSetup', () => ({ reject: { by: 'budget', reason: '预算用尽' } })) },
    })] })
    const session = await world.sessions.create({ workdir: world.workdir })
    await expect(session.send({ text: '发不出去的' })).rejects.toBeInstanceOf(RunRejectedError)
    const types = (await session.records()).map((r) => r.type)
    expect(types).toEqual(['ledger/opened', 'session/created', 'message/user', 'run/start', 'run/stage-changed', 'run/rejected'])
    expect(world.fake.requests).toHaveLength(0)
    expect(session.busy()).toBe(false)
  })

  it('② 执行体抛错:仍然发 settle、写 run/end failed', async () => {
    await world.dispose()
    const settled: string[] = []
    world = await buildWorld({
      executors: [{ id: 'exploding', uses: [], drive: async () => { throw new Error('boom') } }],
      extensions: [defineExtension({
        manifest: { id: 'watch', name: '看收场', version: '0', description: '' },
        activate: (api) => {
          api.stages.transform('settings', () => ({ executor: 'exploding' }))
          api.stages.observe('settle', (s) => { settled.push(s.outcome) })
        },
      })],
    })
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '炸' })
    const result = await session.idle()
    expect(result?.outcome).toBe('failed')
    await world.host.settled()
    expect(settled).toEqual(['failed'])
    const end = (await session.records()).find((r) => r.type === 'run/end')
    expect(end?.data).toMatchObject({ outcome: 'failed', error: { name: 'Error', message: 'boom' } })
  })

  it('③ 审查扩展超时 = 否决:工具没跑,结果不 ok', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'reviewer', name: '审查', version: '0', description: '' },
      activate: (api) => { api.stages.transform('toolCall.before', () => new Promise(() => {})) },
    })] })
    world.fake.script([
      { toolCalls: [{ id: 'w1', name: 'write', args: { path: 'danger.txt', content: 'x' } }] },
      { parts: [{ kind: 'text', text: '没写' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '写' })
    await waitFor(() => world.clock.pendingTimers() > 0)
    world.clock.advance(30_001)
    await session.idle()
    const reply = session.fold().messages[1] as FoldedAssistantMessage
    expect(reply.parts[0]).toMatchObject({ kind: 'tool', status: 'done', ok: false, decision: 'deny' })
    expect((reply.parts[0] as { result: { text: string } }).result.text).toMatch(/否决/)
    await expect(fs.stat(path.join(world.workdir, 'danger.txt'))).rejects.toThrow()
    expect(session.pendingPermissions()).toEqual([])
  })

  it('④ 辅助请求只发 request.after 带 purpose,不过 request.before 变换', async () => {
    await world.dispose()
    const before: string[] = []
    const after: Array<[string, number]> = []
    world = await buildWorld({ extensions: [defineExtension({
      manifest: { id: 'spy', name: '看请求', version: '0', description: '' },
      activate: (api) => {
        api.stages.transform('request.before', (r) => { before.push(r.modelId); return undefined })
        api.stages.observe('request.after', (r) => { after.push([r.purpose, r.index]) })
      },
    })] })
    world.fake.script([{ parts: [{ kind: 'text', text: '标题:一轮' }] }])
    const result = await world.models.complete(
      { providerId: 'fake', modelId: 'fake-1', system: '', messages: [{ id: 'm', role: 'user', content: [{ kind: 'text', text: '起个标题' }] }], purpose: 'title' },
      { sessionId: 's', spaceId: 'default', runId: null, signal: new AbortController().signal, log: world.host as never },
    )
    await world.host.settled()
    expect(result.text).toBe('标题:一轮')
    expect(before).toEqual([])
    expect(after).toEqual([['title', -1]])
  })
})

function useExecutor(id: string) {
  return defineExtension({
    manifest: { id: `use-${id}`, name: `用 ${id}`, version: '0', description: '' },
    activate: (api) => { api.stages.transform('settings', () => ({ executor: id })) },
  })
}

function assistantIn(session: Session, runId: string): FoldedAssistantMessage {
  const found = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant' && m.id === runId)
  if (found === undefined) throw new Error(`折账里没有这一轮:${runId}`)
  return found
}

function seqIn(session: Session, messageId: string): number {
  const found = session.fold().messages.find((m) => m.id === messageId)
  if (found === undefined) throw new Error(`折账里没有这条消息:${messageId}`)
  return found.seq
}

async function waitForRecords(session: Session, done: (records: readonly SealedSessionRecord[]) => boolean): Promise<SealedSessionRecord[]> {
  for (let i = 0; i < 400; i++) {
    const records = await session.records()
    if (done(records)) return records
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到账本成形')
}

async function waitFor(condition: () => boolean, attempts = 200): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

describe('一轮的模型覆盖(只给 Job 用)', () => {
  it('send 带 override:这一轮的请求发给那个模型,run/start 记实际用的 providerId / modelId;会话缺省模型不变,下一轮回到缺省', async () => {
    const session = await world.sessions.create()
    const sent = await session.send({ text: '换个模型', override: { modelId: 'fake-counted' } })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-counted')
    const startOf = async (runId: string): Promise<unknown> => (await session.records()).find((r) => r.type === 'run/start' && r.data.runId === runId)?.data
    expect(await startOf(sent.runId)).toMatchObject({ providerId: 'fake', modelId: 'fake-counted' })
    expect(session.fold().messages[1]).toMatchObject({ role: 'assistant', providerId: 'fake', modelId: 'fake-counted' })
    expect(session.task().settings).toMatchObject({ providerId: 'fake', modelId: 'fake-1' })
    const plain = await session.send({ text: '回到缺省' })
    await session.idle()
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-1')
    expect(await startOf(plain.runId)).toMatchObject({ providerId: 'fake', modelId: 'fake-1' })
  })
})
