import { afterEach, describe, expect, it } from 'vitest'
import { InMemoryTransport, type CallToolResult, type Tool as McpRemoteTool, type Transport } from '@modelcontextprotocol/client'
import { Server } from '@modelcontextprotocol/server'
import { Client as ContractHttpClient, Transport as ContractHttpTransport, type ContractClient } from '@onething/client-next/client-next'
import { mcpContract, type McpServerCard } from '@onething/contract/mcp'
import { sessionContract } from '@onething/contract/session'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { defineExtension, type ExtensionDefinition, type ToolContext } from '@onething/backend-next/extension'
import { createStderrLogger } from '@onething/backend-next/logging'
import type { ToolSelection } from '@onething/backend-next/toolkit'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { agentExtension } from '../../agent/agent-extension.js'
import { answerMcpElicitation } from '../mcp-elicitation.js'
import { MCP_ENVIRONMENT_TOOL_LIMIT, mcpEnvironmentText } from '../mcp-environment.js'
import { createMcpExtension } from '../mcp-extension.js'
import { mcpSettingsSchema, type McpServerSettings, type McpSettings } from '../mcp-settings.js'
import { MCP_ALWAYS_LABEL, MCP_TOOL_ID_MAX_CHARS, McpTool, allocateMcpToolIds } from '../mcp-tool.js'
import type { McpTransportHandle } from '../mcp-transport.js'

type CallHandler = (name: string, args: Record<string, unknown>, server: Server) => Promise<CallToolResult>

class FakeMcpServer {
  connects = 0
  current: Server | null = null
  readonly calls: Array<{ name: string; args: Record<string, unknown> }> = []

  constructor(public tools: McpRemoteTool[], private readonly onCall: CallHandler = async () => ({ content: [] })) {}

  open(): McpTransportHandle {
    this.connects += 1
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const server = new Server({ name: 'fake', version: '1.0.0' }, { capabilities: { tools: { listChanged: true } } })
    server.setRequestHandler('tools/list', async () => ({ tools: this.tools }))
    server.setRequestHandler('tools/call', async (request) => {
      const args = request.params.arguments ?? {}
      this.calls.push({ name: request.params.name, args })
      return this.onCall(request.params.name, args, server)
    })
    void server.connect(serverSide)
    this.current = server
    return { transport: clientSide, pid: () => null, stderrTail: () => '' }
  }
}

const tool = (name: string, description?: string): McpRemoteTool => ({ name, ...(description === undefined ? {} : { description }), inputSchema: { type: 'object', properties: { text: { type: 'string' } } } })

const stdio = (id: string, extra: Partial<McpServerSettings> = {}): Record<string, unknown> => ({ id, transport: 'stdio', command: 'in-memory', ...extra })

interface ToolsProbeExports extends Record<string, unknown> {
  resolve(selection: readonly string[]): ToolSelection
}

const toolsProbe = defineExtension({
  manifest: { id: 'tools-probe', name: 'tools-probe', version: '0', description: '测试用:交出 api.tools.resolve' },
  activate(api) {
    const exports: ToolsProbeExports = { resolve: (selection) => api.tools.resolve(selection) }
    return exports
  },
})

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

interface Opened {
  readonly w: World
  readonly mcp: ContractClient<typeof mcpContract>
  readonly resolve: (selection: readonly string[]) => ToolSelection
  readonly signals: Array<{ name: string; payload: unknown }>
  readonly logs: Array<Record<string, unknown>>
}

async function open(fakes: Record<string, FakeMcpServer | (() => McpTransportHandle)>, more: readonly ExtensionDefinition[] = []): Promise<Opened> {
  const logs: Array<Record<string, unknown>> = []
  const extension = createMcpExtension((server) => {
    const fake = fakes[server.id]
    if (fake === undefined) throw new Error(`测试里没有 ${server.id} 这台假服务器`)
    return fake instanceof FakeMcpServer ? fake.open() : fake()
  })
  const w = world = await buildWorld({ extensions: [extension, toolsProbe, ...more], http: true, log: createStderrLogger('test', (line) => { logs.push(JSON.parse(line) as Record<string, unknown>) }) })
  const signals: Array<{ name: string; payload: unknown }> = []
  w.signals.onAny((name, payload) => { if (name === 'mcp.status') signals.push({ name, payload }) })
  const mcp = new ContractHttpClient(new ContractHttpTransport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(mcpContract)
  const probe = w.host.exportsOf('tools-probe') as ToolsProbeExports
  return { w, mcp, resolve: probe.resolve, signals, logs }
}

async function configure(w: World, servers: ReadonlyArray<Record<string, unknown>>): Promise<void> {
  await w.settings.patch('mcp', { servers })
}

async function cards(mcp: ContractClient<typeof mcpContract>): Promise<McpServerCard[]> {
  return (await mcp.queries.servers({})).servers
}

async function waitForCard(mcp: ContractClient<typeof mcpContract>, id: string, test: (card: McpServerCard) => boolean): Promise<McpServerCard> {
  for (let i = 0; i < 400; i++) {
    const card = (await cards(mcp)).find((c) => c.id === id)
    if (card !== undefined && test(card)) return card
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等不到 ${id} 的卡片满足条件:${JSON.stringify(await cards(mcp))}`)
}

async function waitFor(condition: () => boolean, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}

type SessionHandle = Awaited<ReturnType<World['sessions']['create']>>

function mcpBlock(session: SessionHandle): unknown {
  return session.task().memory.turn.find((block) => block.key === 'mcp')?.text ?? null
}

function toolParts(session: SessionHandle): Array<{ toolId: string; ok: boolean | undefined; text: unknown }> {
  const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
  return (reply?.parts ?? []).flatMap((p) => (p.kind === 'tool' ? [{ toolId: p.toolId, ok: p.ok, text: p.result !== undefined && 'text' in p.result ? p.result.text : null }] : []))
}

describe('mcp 扩展:连接与登记', () => {
  it('连上后每只远端工具登记成按需工具、集合 mcp:<id> 展开成全部;不在核心缺省面上;卡片 connected;环境块一行;没说明的工具写「<服务器名> 的 <工具名>」、schema 原样', async () => {
    const fake = new FakeMcpServer([tool('echo', '回显 text'), tool('add')])
    const { w, mcp, resolve } = await open({ srv: fake })
    const before = await w.sessions.create({ workdir: w.workdir })
    expect(mcpBlock(before)).toBeNull()
    await configure(w, [stdio('srv', { name: '演示' })])
    const card = await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    expect(card).toEqual({ id: 'srv', name: '演示', enabled: true, status: 'connected', error: null, tools: ['mcp__srv__echo', 'mcp__srv__add'] })
    expect(resolve(['mcp:srv'])).toEqual({ tools: ['mcp__srv__add', 'mcp__srv__echo'], unknown: [] })
    const coding = await w.sessions.create({ workdir: w.workdir })
    expect(coding.task().settings.tools).toEqual(['bash', 'edit', 'read', 'stop', 'tools_load', 'write'])
    expect(mcpBlock(coding)).toBe('演示: connected, 2 tools (set mcp:srv): mcp__srv__echo, mcp__srv__add')
    expect(mcpBlock(before)).toBe('演示: connected, 2 tools (set mcp:srv): mcp__srv__echo, mcp__srv__add')

    const chat = await w.sessions.create({})
    await chat.loadTools(['mcp:srv'])
    w.fake.script([{ parts: [{ kind: 'text', text: '看看面' }] }])
    await chat.send({ text: '在吗' })
    await chat.idle()
    const specs = w.fake.requests[0].tools
    expect(specs.map((t) => t.name)).toEqual(['bash', 'edit', 'mcp__srv__add', 'mcp__srv__echo', 'read', 'stop', 'tools_load', 'write'])
    expect(specs.find((t) => t.name === 'mcp__srv__echo')).toMatchObject({ description: '回显 text', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } })
    expect(specs.find((t) => t.name === 'mcp__srv__add')?.description).toBe('演示 的 add')
  })

  it('环境块 mcp 只挂在挑了 tools_load 的会话上(清单声明 environment 排在 agent 之后,哪怕装载时 mcp 在 agent 前面):内置 chat 没挑,面上没有 tools_load、没有 mcp 块、加载过的不进面;内置 coding 挑了,两样都有', async () => {
    const fake = new FakeMcpServer([tool('echo')])
    const { w, mcp } = await open({ srv: fake }, [agentExtension])
    await configure(w, [stdio('srv')])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    const chat = await w.sessions.create({})
    await chat.loadTools(['mcp:srv'])
    expect(chat.fold().meta.loadedTools).toEqual(['mcp:srv'])
    expect(chat.task().settings.tools).toEqual([])
    expect(mcpBlock(chat)).toBeNull()
    const coding = await w.sessions.create({ workdir: w.workdir })
    expect(coding.task().settings.tools).toEqual(['bash', 'edit', 'read', 'stop', 'tools_load', 'write'])
    expect(mcpBlock(coding)).toBe('srv: connected, 1 tool (set mcp:srv): mcp__srv__echo')
    await coding.loadTools(['mcp:srv'])
    expect(coding.task().settings.tools).toEqual(['bash', 'edit', 'mcp__srv__echo', 'read', 'stop', 'tools_load', 'write'])
  })

  it('tools/list_changed 之后按差集:加一只、删一只,集合跟着变,环境重算、发 mcp.status', async () => {
    const fake = new FakeMcpServer([tool('a'), tool('b')])
    const { w, mcp, resolve, signals } = await open({ srv: fake })
    await configure(w, [stdio('srv')])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    const session = await w.sessions.create({})
    expect(mcpBlock(session)).toBe('srv: connected, 2 tools (set mcp:srv): mcp__srv__a, mcp__srv__b')
    const signalsBefore = signals.length
    fake.tools = [tool('b'), tool('c')]
    await fake.current!.sendToolListChanged()
    const card = await waitForCard(mcp, 'srv', (c) => c.tools.includes('mcp__srv__c'))
    expect(card.tools).toEqual(['mcp__srv__b', 'mcp__srv__c'])
    expect(resolve(['mcp:srv'])).toEqual({ tools: ['mcp__srv__b', 'mcp__srv__c'], unknown: [] })
    expect(resolve(['mcp__srv__a']).unknown).toEqual(['mcp__srv__a'])
    expect(mcpBlock(session)).toBe('srv: connected, 2 tools (set mcp:srv): mcp__srv__b, mcp__srv__c')
    expect(signals.slice(signalsBefore)).toContainEqual({ name: 'mcp.status', payload: { id: 'srv', status: 'connected', error: null } })
    expect(fake.connects).toBe(1)
  })

  it('设置改:关一台 → 它的工具与集合注销、卡片 disabled、环境块写已停用;改另一台的 args → 断了重连(连接计数 2);删掉 → 卡片没了', async () => {
    const one = new FakeMcpServer([tool('x')])
    const two = new FakeMcpServer([tool('y')])
    const { w, mcp, resolve } = await open({ one, two })
    await configure(w, [stdio('one'), stdio('two')])
    await waitForCard(mcp, 'one', (c) => c.status === 'connected')
    await waitForCard(mcp, 'two', (c) => c.status === 'connected')
    await configure(w, [stdio('one', { enabled: false }), stdio('two')])
    expect(await waitForCard(mcp, 'one', (c) => c.status === 'disabled')).toEqual({ id: 'one', name: 'one', enabled: false, status: 'disabled', error: null, tools: [] })
    expect(resolve(['mcp:one', 'mcp__one__x'])).toEqual({ tools: [], unknown: ['mcp:one', 'mcp__one__x'] })
    const session = await w.sessions.create({})
    expect(mcpBlock(session)).toBe('one: disabled\ntwo: connected, 1 tool (set mcp:two): mcp__two__y')
    expect(two.connects).toBe(1)

    await configure(w, [stdio('one', { enabled: false }), stdio('two', { args: ['--verbose'] })])
    await waitFor(() => two.connects === 2)
    await waitForCard(mcp, 'two', (c) => c.status === 'connected')
    expect(resolve(['mcp:two']).tools).toEqual(['mcp__two__y'])
    expect(one.connects).toBe(1)

    await configure(w, [stdio('one', { enabled: false })])
    await waitFor(() => resolve(['mcp:two']).unknown.length === 1)
    expect((await cards(mcp)).map((c) => c.id)).toEqual(['one'])
  })

  it('mcp.reconnect:断了重连一台、连接计数加一、答 connected 的卡片;id 不在设置里答 MCP_SERVER_NOT_FOUND', async () => {
    const fake = new FakeMcpServer([tool('x')])
    const { w, mcp } = await open({ srv: fake })
    await configure(w, [stdio('srv')])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    expect(await mcp.commands.reconnect({ id: 'srv' })).toEqual({ server: { id: 'srv', name: 'srv', enabled: true, status: 'connected', error: null, tools: ['mcp__srv__x'] } })
    expect(fake.connects).toBe(2)
    await expect(mcp.commands.reconnect({ id: 'ghost' })).rejects.toMatchObject({ code: 'MCP_SERVER_NOT_FOUND' })
  })

  it('连接失败不抛:卡片 disconnected、原因是连接那一步的错误加 stderr 最后一行(传输先报关闭、后报错误时也一样,bun 起子进程失败就是这个顺序);别的服务器照连;记一行 warn', async () => {
    const closesThenFails = (): McpTransportHandle => {
      const transport: Transport = {
        start: async () => {
          transport.onclose?.()
          throw new Error('posix_spawn 失败:ENOENT')
        },
        send: async () => {},
        close: async () => {},
      }
      return { transport, pid: () => null, stderrTail: () => 'boot\n找不到入口模块\n' }
    }
    const healthy = new FakeMcpServer([tool('x')])
    const { w, mcp, logs } = await open({ broken: closesThenFails, healthy })
    await configure(w, [stdio('broken'), stdio('healthy')])
    expect(await waitForCard(mcp, 'broken', (c) => c.status === 'disconnected')).toEqual({ id: 'broken', name: 'broken', enabled: true, status: 'disconnected', error: 'posix_spawn 失败:ENOENT;stderr 最后一行:找不到入口模块', tools: [] })
    await waitForCard(mcp, 'healthy', (c) => c.status === 'connected')
    const session = await w.sessions.create({})
    expect(mcpBlock(session)).toBe('broken: disconnected (posix_spawn 失败:ENOENT;stderr 最后一行:找不到入口模块)\nhealthy: connected, 1 tool (set mcp:healthy): mcp__healthy__x')
    expect(logs.filter((row) => row.msg === 'mcp server disconnected')).toEqual([expect.objectContaining({ level: 'warn', serverId: 'broken' })])
  })
})

describe('mcp 扩展:调用', () => {
  it('run 转发 tools/call:text 块拼起来、别的块一句「<type> 块」(不是图片的图片块写明没交给模型);isError 与服务器抛错都是结果不 ok 带原因;chat 会话(没有工作目录)也能用;每次调用问人(mcp_call)', async () => {
    const fake = new FakeMcpServer([tool('echo'), tool('fail'), tool('boom')], async (name, args) => {
      if (name === 'echo') return { content: [{ type: 'text', text: `收到 ${String(args.text)}` }, { type: 'text', text: '第二块' }, { type: 'image', data: 'aGk=', mimeType: 'image/png' }] }
      if (name === 'fail') return { content: [{ type: 'text', text: '参数不对' }], isError: true }
      throw new Error('服务器里炸了')
    })
    const { w, mcp } = await open({ srv: fake })
    await configure(w, [stdio('srv')])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    const session = await w.sessions.create({})
    await session.loadTools(['mcp:srv'])
    w.fake.script([
      { toolCalls: [{ id: 'c1', name: 'mcp__srv__echo', args: { text: 'hi' } }, { id: 'c2', name: 'mcp__srv__fail', args: {} }, { id: 'c3', name: 'mcp__srv__boom', args: {} }] },
      { parts: [{ kind: 'text', text: '调完了' }] },
    ])
    await session.send({ text: '三个都调' })
    for (let answered = 0; answered < 3; answered++) {
      await waitFor(() => session.pendingPermissions().length === 1)
      const [card] = session.pendingPermissions()
      expect(card.effects).toEqual(['mcp_call'])
      session.respondPermission(card.requestId, 'allow')
      await waitFor(() => session.pendingPermissions()[0]?.requestId !== card.requestId)
    }
    expect((await session.idle())?.outcome).toBe('completed')
    expect(fake.calls).toEqual([{ name: 'echo', args: { text: 'hi' } }, { name: 'fail', args: {} }, { name: 'boom', args: {} }])
    const [echo, fail, boom] = toolParts(session)
    expect(echo).toEqual({ toolId: 'mcp__srv__echo', ok: true, text: '收到 hi\n第二块\nimage 块(不是 PNG、JPEG、GIF、WebP 图片,没交给模型)' })
    expect(fail.ok).toBe(false)
    expect(fail.text).toContain('参数不对')
    expect(boom.ok).toBe(false)
    expect(boom.text).toContain('服务器里炸了')
  })

  it('图片块(和带图片 blob 的 resource 块)存成附图,文字里写「[图片 N]」;下一次请求的 tool_result 里带着图;文字超过 32KB 被截断时图还在;看不了图的模型拿到一句说明', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([0, 0, 0, 56, 0, 0, 0, 28]), Buffer.alloc(9), Buffer.from('IEND')])
    const long = '树'.repeat(20_000)
    const fake = new FakeMcpServer([tool('look')], async () => ({
      content: [
        { type: 'text', text: long },
        { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
        { type: 'resource', resource: { uri: 'shot://2', mimeType: 'image/png', blob: png.toString('base64') } },
      ],
    }))
    const { w, mcp } = await open({ srv: fake })
    await configure(w, [{ ...stdio('srv'), approval: 'auto' }])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    const session = await w.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await session.loadTools(['mcp:srv'])
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'mcp__srv__look', args: {} }] }, { parts: [{ kind: 'text', text: '看到了' }] }])
    await session.send({ text: '看一眼' })
    expect((await session.idle())?.outcome).toBe('completed')
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    const part = reply?.parts.find((p) => p.kind === 'tool')
    const result = part?.kind === 'tool' ? part.result : undefined
    expect(result !== undefined && 'text' in result ? result.media?.map((m) => [m.name, m.ref.mime]) : null).toEqual([['look 的图片 1', 'image/png'], ['look 的图片 2', 'image/png']])
    expect(result !== undefined && 'text' in result ? result.fullBytes : null).toBeGreaterThan(32 * 1024)
    const sent = w.fake.requests.at(-1)!.messages.flatMap((m) => m.content).find((p) => p.kind === 'tool_result')
    expect(sent?.kind === 'tool_result' ? sent.media?.map((m) => [m.kind, m.mime, Buffer.from(m.data, 'base64').equals(png)]) : null).toEqual([['image', 'image/png', true], ['image', 'image/png', true]])
    expect(sent?.kind === 'tool_result' ? sent.content.length : 0).toBeLessThan(long.length)

    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    w.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '再说一句' })
    await session.idle()
    const again = w.fake.requests.at(-1)!.messages.flatMap((m) => m.content).find((p) => p.kind === 'tool_result')
    expect(again?.kind === 'tool_result' ? again.media : 'none').toBeUndefined()
    expect(again?.kind === 'tool_result' ? again.content : '').toContain('look 的图片 1')
  })

  it('工具名里不合法的字符换成 _、撞名加 _2;同一台服务器 list_changed 之后旧名字的 id 不变', async () => {
    const fake = new FakeMcpServer([tool('a.b'), tool('a_b'), tool('读/写')])
    const { w, mcp } = await open({ srv: fake })
    await configure(w, [stdio('srv')])
    expect((await waitForCard(mcp, 'srv', (c) => c.status === 'connected')).tools).toEqual(['mcp__srv__a_b', 'mcp__srv__a_b_2', 'mcp__srv_____'])
    fake.tools = [tool('a_b'), tool('a.b')]
    await fake.current!.sendToolListChanged()
    const card = await waitForCard(mcp, 'srv', (c) => c.tools.length === 2)
    expect(card.tools).toEqual(['mcp__srv__a_b_2', 'mcp__srv__a_b'])
  })
})

describe('mcp 扩展:按服务器自动(approval)', () => {
  const echoServer = (): FakeMcpServer => new FakeMcpServer([tool('echo')], async (_name, args) => ({ content: [{ type: 'text', text: `收到 ${String(args.text)}` }] }))

  async function connected(fake: FakeMcpServer, server: Record<string, unknown>): Promise<Opened> {
    const opened = await open({ srv: fake })
    await configure(opened.w, [server])
    await waitForCard(opened.mcp, 'srv', (c) => c.status === 'connected')
    return opened
  }

  async function sendEcho(session: SessionHandle, w: World, text: string): Promise<void> {
    w.fake.script([{ toolCalls: [{ id: `c-${text}`, name: 'mcp__srv__echo', args: { text } }] }, { parts: [{ kind: 'text', text: '调完了' }] }])
    await session.send({ text })
  }

  const permissionTypes = async (session: SessionHandle): Promise<string[]> => (await session.records()).map((r) => r.type).filter((type) => type.startsWith('permission/'))
  const approvalOf = (w: World): unknown => w.settings.get<McpSettings>('mcp').servers.find((server) => server.id === 'srv')?.approval

  it('设置文件里没有 approval 的老配置照读,缺省 ask;ask 的服务器每次出卡,卡上(含 session.pendingPermissions 查询)带「这台以后自动」;答 allow 只放行这一次,设置不变', async () => {
    expect(mcpSettingsSchema.parse({ servers: [stdio('old')] }).servers[0].approval).toBe('ask')
    const fake = echoServer()
    const { w } = await connected(fake, stdio('srv'))
    expect(approvalOf(w)).toBe('ask')
    const session = await w.sessions.create({})
    await session.loadTools(['mcp:srv'])
    await sendEcho(session, w, 'hi')
    await waitFor(() => session.pendingPermissions().length === 1)
    const [card] = session.pendingPermissions()
    expect([card.effects, card.alwaysLabel]).toEqual([['mcp_call'], MCP_ALWAYS_LABEL])
    const sessions = new ContractHttpClient(new ContractHttpTransport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(sessionContract)
    expect((await sessions.queries.pendingPermissions({ sessionId: session.id })).map((p) => [p.requestId, p.alwaysLabel])).toEqual([[card.requestId, MCP_ALWAYS_LABEL]])
    session.respondPermission(card.requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    expect((await session.records()).find((r) => r.type === 'permission/answered')?.data).toEqual({ requestId: card.requestId, decision: 'allow', by: 'user' })
    expect(approvalOf(w)).toBe('ask')
  })

  it('auto 的服务器普通模式不出卡、不落 permission/* 记录,调用照常跑', async () => {
    const fake = echoServer()
    const { w } = await connected(fake, stdio('srv', { approval: 'auto' }))
    const session = await w.sessions.create({})
    await session.loadTools(['mcp:srv'])
    await sendEcho(session, w, 'hi')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await permissionTypes(session)).toEqual([])
    expect(toolParts(session)).toEqual([{ toolId: 'mcp__srv__echo', ok: true, text: '收到 hi' }])
  })

  it('答 always:这一次照跑、账本 permission/answered 记 always、这台的 approval 变成 auto 且不断开重连;下一次调用不出卡', async () => {
    const fake = echoServer()
    const { w, logs } = await connected(fake, stdio('srv'))
    const session = await w.sessions.create({})
    await session.loadTools(['mcp:srv'])
    await sendEcho(session, w, 'first')
    await waitFor(() => session.pendingPermissions().length === 1)
    const [card] = session.pendingPermissions()
    expect(session.respondPermission(card.requestId, 'always')).toBe(true)
    expect((await session.idle())?.outcome).toBe('completed')
    expect((await session.records()).find((r) => r.type === 'permission/answered')?.data).toEqual({ requestId: card.requestId, decision: 'allow', by: 'user', always: true })
    expect(session.fold().permissions.map((p) => [p.decision, p.by, p.always])).toEqual([['allow', 'user', true]])
    expect(approvalOf(w)).toBe('auto')

    await sendEcho(session, w, 'second')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await permissionTypes(session)).toEqual(['permission/asked', 'permission/answered'])
    expect(fake.calls).toEqual([{ name: 'echo', args: { text: 'first' } }, { name: 'echo', args: { text: 'second' } }])
    expect(fake.connects).toBe(1)
    expect(logs.filter((row) => row.msg === 'mcp server disconnected')).toEqual([])
  })

  it('改回 ask 下一次调用就又出卡(每次现读设置,不重连)', async () => {
    const fake = echoServer()
    const { w } = await connected(fake, stdio('srv', { approval: 'auto' }))
    await configure(w, [stdio('srv', { approval: 'ask' })])
    const session = await w.sessions.create({})
    await session.loadTools(['mcp:srv'])
    await sendEcho(session, w, 'hi')
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'deny')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(fake.calls).toEqual([])
    expect(fake.connects).toBe(1)
  })
})

describe('mcp 扩展:服务器反过来问人(elicitation)', () => {
  const askingServer = (requestedSchema: { type: 'object'; properties: Record<string, { type: 'string' }> }): FakeMcpServer => new FakeMcpServer([tool('ask')], async (_name, _args, server) => {
    const answer = await server.elicitInput({ message: '允许操作计算器吗?', requestedSchema })
    return { content: [{ type: 'text', text: answer.action }] }
  })

  async function callAsk(fake: FakeMcpServer, decisions: ReadonlyArray<'allow' | 'deny'>): Promise<{ text: unknown; asked: Array<{ title: string; effects: readonly string[] }> }> {
    const { w, mcp } = await open({ srv: fake })
    await configure(w, [stdio('srv')])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    const session = await w.sessions.create({})
    await session.loadTools(['mcp:srv'])
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'mcp__srv__ask', args: {} }] }, { parts: [{ kind: 'text', text: '问完了' }] }])
    await session.send({ text: '去问' })
    const asked: Array<{ title: string; effects: readonly string[] }> = []
    for (const decision of decisions) {
      await waitFor(() => session.pendingPermissions().length === 1 && !asked.some((a) => a.title === session.pendingPermissions()[0].title))
      const [card] = session.pendingPermissions()
      asked.push({ title: card.title, effects: card.effects })
      session.respondPermission(card.requestId, decision)
    }
    expect((await session.idle())?.outcome).toBe('completed')
    const records = (await session.records()).filter((r) => r.type === 'permission/asked')
    expect(records).toHaveLength(decisions.length)
    return { text: toolParts(session)[0]?.text, asked }
  }

  it('空表单:经这次在飞调用的 ctx.sys.ask 问人,卡的标题是服务器那句原话、效果 mcp_consent;放行答 accept', async () => {
    const { text, asked } = await callAsk(askingServer({ type: 'object', properties: {} }), ['allow', 'allow'])
    expect(asked[1]).toEqual({ title: '允许操作计算器吗?', effects: ['mcp_consent'] })
    expect(text).toBe('accept')
  })

  it('空表单:拒绝答 decline', async () => {
    const { text } = await callAsk(askingServer({ type: 'object', properties: {} }), ['allow', 'deny'])
    expect(text).toBe('decline')
  })

  it('带字段的表单:不问人,答 decline', async () => {
    const { text, asked } = await callAsk(askingServer({ type: 'object', properties: { name: { type: 'string' } } }), ['allow'])
    expect(asked.map((a) => a.effects)).toEqual([['mcp_call']])
    expect(text).toBe('decline')
  })

  it('auto 的服务器在调用途中问人:普通模式照问(只有 mcp_consent 那张卡,它没有「以后自动」,答 always 整条拒 ALWAYS_NOT_OFFERED、卡照旧等着);YOLO 下不出卡、记 waived、自动答应', async () => {
    const fake = askingServer({ type: 'object', properties: {} })
    const { w, mcp } = await open({ srv: fake })
    await configure(w, [stdio('srv', { approval: 'auto' })])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    const sessions = new ContractHttpClient(new ContractHttpTransport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(sessionContract)
    const session = await w.sessions.create({})
    await session.loadTools(['mcp:srv'])
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'mcp__srv__ask', args: {} }] }, { parts: [{ kind: 'text', text: '问完了' }] }])
    await session.send({ text: '去问' })
    await waitFor(() => session.pendingPermissions().length === 1)
    const [card] = session.pendingPermissions()
    expect([card.title, card.effects, card.alwaysLabel]).toEqual(['允许操作计算器吗?', ['mcp_consent'], null])
    expect(() => session.respondPermission(card.requestId, 'always')).toThrow(expect.objectContaining({ code: 'ALWAYS_NOT_OFFERED' }))
    await expect(sessions.commands.respondPermission({ sessionId: session.id, requestId: card.requestId, decision: 'always' })).rejects.toMatchObject({ code: 'ALWAYS_NOT_OFFERED' })
    expect(session.pendingPermissions().map((p) => p.requestId)).toEqual([card.requestId])
    expect((await sessions.commands.respondPermission({ sessionId: session.id, requestId: card.requestId, decision: 'allow' })).answered).toBe(true)
    expect((await session.idle())?.outcome).toBe('completed')
    expect(toolParts(session)[0]?.text).toBe('accept')
    expect((await session.records()).filter((r) => r.type.startsWith('permission/')).map((r) => r.type)).toEqual(['permission/asked', 'permission/answered'])

    await session.configure({ set: { yolo: true } })
    w.fake.script([{ toolCalls: [{ id: 'c2', name: 'mcp__srv__ask', args: {} }] }, { parts: [{ kind: 'text', text: '又问完了' }] }])
    await session.send({ text: '再去问' })
    expect((await session.idle())?.outcome).toBe('completed')
    const waived = (await session.records()).filter((r) => r.type === 'permission/waived')
    expect(waived.map((r) => [r.data.title, r.data.effects, r.data.by])).toEqual([['允许操作计算器吗?', ['mcp_consent'], 'yolo']])
    const replies = session.fold().messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant')
    expect(replies.at(-1)?.parts.flatMap((p) => (p.kind === 'tool' && p.result !== undefined && 'text' in p.result ? [p.result.text] : []))).toEqual(['accept'])
  })

  it('没有在飞调用时服务器自发问人:答 decline、记一行 warn(no-in-flight-call)', async () => {
    const fake = new FakeMcpServer([tool('x')])
    const { w, mcp, logs } = await open({ srv: fake })
    await configure(w, [stdio('srv')])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    expect(await fake.current!.elicitInput({ message: '在吗', requestedSchema: { type: 'object', properties: {} } })).toEqual({ action: 'decline' })
    expect(logs.filter((row) => row.msg === 'mcp elicitation declined')).toEqual([expect.objectContaining({ level: 'warn', serverId: 'srv', reason: 'no-in-flight-call' })])
  })

  it('URL 模式与带字段的表单:不问人(ctx.sys.ask 不被调)、答 decline、各记一行 info 带原因码', async () => {
    const lines: Array<Record<string, unknown>> = []
    const log = createStderrLogger('test', (line) => { lines.push(JSON.parse(line) as Record<string, unknown>) })
    const inFlight = { sys: { ask: () => { throw new Error('不该问人') } }, sessionId: 's1' } as unknown as ToolContext
    expect(await answerMcpElicitation({ serverId: 'srv', params: { mode: 'url', message: '去浏览器登录', url: 'https://example.invalid/login', elicitationId: 'e1' }, inFlight, log })).toEqual({ action: 'decline' })
    expect(await answerMcpElicitation({ serverId: 'srv', params: { message: '填名字', requestedSchema: { type: 'object', properties: { name: { type: 'string' } } } }, inFlight, log })).toEqual({ action: 'decline' })
    expect(lines.map((row) => [row.level, row.reason])).toEqual([['info', 'url-mode'], ['info', 'form-fields']])
  })
})

describe('mcp 扩展:环境块文案', () => {
  const card = (patch: Partial<McpServerCard>): McpServerCard => ({ id: 'gh', name: 'github', enabled: true, status: 'connected', error: null, tools: [], ...patch })

  it('三态 + 连接中 + 已连接没有工具;一台都没配不回块', () => {
    expect(mcpEnvironmentText([])).toBeNull()
    expect(mcpEnvironmentText([
      card({ tools: ['mcp__gh__issues', 'mcp__gh__pr'] }),
      card({ id: 'db', name: 'db', status: 'disconnected', error: 'spawn x ENOENT' }),
      card({ id: 'off', name: 'off', enabled: false, status: 'disabled' }),
      card({ id: 'slow', name: 'slow', status: 'connecting' }),
      card({ id: 'empty', name: 'empty' }),
    ])).toBe([
      'github: connected, 2 tools (set mcp:gh): mcp__gh__issues, mcp__gh__pr',
      'db: disconnected (spawn x ENOENT)',
      'off: disabled',
      'slow: connecting',
      'empty: connected, no tools',
    ].join('\n'))
  })

  it(`超过 ${MCP_ENVIRONMENT_TOOL_LIMIT} 个只列前 ${MCP_ENVIRONMENT_TOOL_LIMIT} 个加「and N more」`, () => {
    const tools = Array.from({ length: 42 }, (_, i) => `mcp__gh__t${i}`)
    const text = mcpEnvironmentText([card({ tools })])
    expect(text).toBe(`github: connected, 42 tools (set mcp:gh): ${tools.slice(0, 30).join(', ')} and 12 more`)
  })
})

describe('McpTool 与工具 id', () => {
  it('tier on-demand、没有用法段', () => {
    const mcpTool = new McpTool({ id: 'mcp__s__x', remoteName: 'x', description: 'd', inputSchema: { type: 'object' } }, { call: () => Promise.resolve({ text: '' }), approval: () => 'ask', approveAutomatically: () => Promise.resolve() })
    expect([mcpTool.tier, mcpTool.usage]).toEqual(['on-demand', undefined])
    expect(mcpTool.parse(undefined)).toEqual({})
    expect(() => mcpTool.parse([1])).toThrow('参数要是一个 JSON 对象')
  })

  it(`id 超过 ${MCP_TOOL_ID_MAX_CHARS} 字截短,截短后撞名照样加后缀`, () => {
    const long = 'x'.repeat(80)
    const ids = allocateMcpToolIds('srv', [long, `${long}y`], new Map())
    expect([...ids.values()]).toEqual([`mcp__srv__${'x'.repeat(MCP_TOOL_ID_MAX_CHARS - 10)}`, `mcp__srv__${'x'.repeat(MCP_TOOL_ID_MAX_CHARS - 12)}_2`])
  })
})
