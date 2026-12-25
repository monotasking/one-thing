import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { InMemoryTransport, type CallToolResult, type Tool as McpRemoteTool, type Transport } from '@modelcontextprotocol/client'
import { Server } from '@modelcontextprotocol/server'
import { Client as ContractHttpClient, Transport as ContractHttpTransport, type ContractClient } from '@onething/client-next/client-next'
import { mcpContract, type McpServerCard } from '@onething/contract/mcp'
import { sessionContract } from '@onething/contract/session'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { defineExtension, type ExtensionDefinition } from '@onething/backend-next/extension'
import { createStderrLogger } from '@onething/backend-next/logging'
import type { ToolSelection } from '@onething/backend-next/toolkit'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { agentExtension } from '../../agent/agent-extension.js'
import { answerMcpElicitation } from '../mcp-elicitation.js'
import { MCP_ALWAYS_LABEL } from '../mcp-call.js'
import type { McpCaller } from '../mcp-connection.js'
import { MCP_ENVIRONMENT_ACTION_LIMIT, mcpServerEntry } from '../mcp-environment.js'
import { createMcpExtension } from '../mcp-extension.js'
import { MCP_MANUAL_LIMIT_CHARS } from '../mcp-manual.js'
import { mcpSettingsSchema, type McpServerSettings, type McpSettings } from '../mcp-settings.js'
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

async function ownTurn(w: World, session: SessionHandle, command: string, args: Record<string, unknown> = {}): Promise<void> {
  w.fake.script([{ toolCalls: [{ id: `c${w.fake.requests.length}`, name: 'bash', args: { desc: '叫连接器', command, ...args } }] }, { parts: [{ kind: 'text', text: '好了' }] }])
  await session.send({ text: '去做' })
}

async function ran(w: World, session: SessionHandle, command: string): Promise<string> {
  await ownTurn(w, session, command)
  expect((await session.idle())?.outcome).toBe('completed')
  return String(toolParts(session).at(-1)?.text)
}

const usage = 'Connected services. Each works like a skill: before using one for the first time, read its SKILL.md with the read tool, then run its command with the bash tool.\n'

const manualFile = (w: World, id: string): string => path.join(w.root, 'store', 'ext', 'mcp', 'derived', id, 'SKILL.md')

const entry = (w: World, id: string, actions: string, name = id): string => `<skill>\n  <name>${id}</name>\n  <description>${name}: ${actions}</description>\n  <location>${manualFile(w, id)}</location>\n  <command>mcp-call ${id}</command>\n</skill>`

function toolParts(session: SessionHandle): Array<{ toolId: string; ok: boolean | undefined; text: unknown }> {
  const replies = session.fold().messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant')
  return replies.flatMap((reply) => reply.parts).flatMap((p) => (p.kind === 'tool' ? [{ toolId: p.toolId, ok: p.ok, text: p.result !== undefined && 'text' in p.result ? p.result.text : null }] : []))
}

describe('mcp 扩展:连接与登记', () => {
  it('连上后工具面一只不多,环境块多两行:怎么用、这台有哪些操作;卡片上是服务器给的原名;集合 mcp:<id> 认得出但不带成员', async () => {
    const fake = new FakeMcpServer([tool('echo', '回显 text'), tool('add')])
    const { w, mcp, resolve } = await open({ srv: fake })
    const before = await w.sessions.create({ workdir: w.workdir })
    const surface = before.task().settings.tools
    expect(mcpBlock(before)).toBeNull()
    await configure(w, [stdio('srv', { name: '演示' })])
    const card = await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    expect(card).toEqual({ id: 'srv', name: '演示', enabled: true, status: 'connected', error: null, tools: ['echo', 'add'] })
    expect(resolve(['mcp:srv'])).toEqual({ tools: [], unknown: [] })
    expect(mcpBlock(before)).toBe(`${usage}${entry(w, 'srv', '2 actions: echo, add', '演示')}`)
    expect(before.task().settings.tools).toEqual(surface)
  })

  it('环境块 mcp 只挂在有 bash 的会话上:内置 coding 与线程有,项目、聊天、渠道没有;工具里点了名的 agent 只看得到那几台', async () => {
    const { w, mcp } = await open({ one: new FakeMcpServer([tool('a')]), two: new FakeMcpServer([tool('b')]) }, [agentExtension])
    await configure(w, [stdio('one'), stdio('two')])
    await waitForCard(mcp, 'one', (c) => c.status === 'connected')
    await waitForCard(mcp, 'two', (c) => c.status === 'connected')
    const both = `${usage}${entry(w, 'one', '1 action: a')}\n${entry(w, 'two', '1 action: b')}`
    const coding = await w.sessions.create({ workdir: w.workdir })
    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir })
    const chat = await w.sessions.create({})
    expect([coding, project, chat].map(mcpBlock)).toEqual([both, null, null])

    await coding.configure({ set: { tools: ['bash', 'mcp:two'] } })
    expect(coding.task().settings.tools).toEqual(['bash'])
    expect(mcpBlock(coding)).toBe(`${usage}${entry(w, 'two', '1 action: b')}`)
    const refused = await ran(w, coding, 'mcp-call one --help')
    expect(refused).toBe(`error: no server named one\n\nUsage: mcp-call <server> <action> --param value\nBefore using a server for the first time, read its SKILL.md.\n\nServers:\n\n${entry(w, 'two', '1 action: b')}\n[exit 1]`)
  })

  it('tools/list_changed 之后重读清单:卡片与环境块跟着变、发 mcp.status,不重连', async () => {
    const fake = new FakeMcpServer([tool('a'), tool('b')])
    const { w, mcp, signals } = await open({ srv: fake })
    await configure(w, [stdio('srv')])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    const session = await w.sessions.create({ workdir: w.workdir })
    expect(mcpBlock(session)).toBe(`${usage}${entry(w, 'srv', '2 actions: a, b')}`)
    const signalsBefore = signals.length
    fake.tools = [tool('b'), tool('c')]
    await fake.current!.sendToolListChanged()
    const card = await waitForCard(mcp, 'srv', (c) => c.tools.includes('c'))
    expect(card.tools).toEqual(['b', 'c'])
    const manual = await fs.readFile(manualFile(w, 'srv'), 'utf8')
    expect([manual.includes('### c'), manual.includes('### a')]).toEqual([true, false])
    expect(mcpBlock(session)).toBe(`${usage}${entry(w, 'srv', '2 actions: b, c')}`)
    expect(signals.slice(signalsBefore)).toContainEqual({ name: 'mcp.status', payload: { id: 'srv', status: 'connected', error: null } })
    expect(fake.connects).toBe(1)
  })

  it('设置改:关一台 → 卡片 disabled、环境块写已停用;改另一台的 args → 断了重连(连接计数 2);删掉 → 卡片没了', async () => {
    const one = new FakeMcpServer([tool('x')])
    const two = new FakeMcpServer([tool('y')])
    const { w, mcp, resolve } = await open({ one, two })
    await configure(w, [stdio('one'), stdio('two')])
    await waitForCard(mcp, 'one', (c) => c.status === 'connected')
    await waitForCard(mcp, 'two', (c) => c.status === 'connected')
    await configure(w, [stdio('one', { enabled: false }), stdio('two')])
    expect(await waitForCard(mcp, 'one', (c) => c.status === 'disabled')).toEqual({ id: 'one', name: 'one', enabled: false, status: 'disabled', error: null, tools: [] })
    const session = await w.sessions.create({ workdir: w.workdir })
    expect(mcpBlock(session)).toBe(`${usage}one: disabled\n${entry(w, 'two', '1 action: y')}`)
    expect(two.connects).toBe(1)

    await configure(w, [stdio('one', { enabled: false }), stdio('two', { args: ['--verbose'] })])
    await waitFor(() => two.connects === 2)
    await waitForCard(mcp, 'two', (c) => c.status === 'connected')
    expect(one.connects).toBe(1)

    await configure(w, [stdio('one', { enabled: false })])
    await waitFor(() => resolve(['mcp:two']).unknown.length === 1)
    expect((await cards(mcp)).map((c) => c.id)).toEqual(['one'])
    await expect(fs.access(manualFile(w, 'two'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('mcp.reconnect:断了重连一台、连接计数加一、答 connected 的卡片;id 不在设置里答 MCP_SERVER_NOT_FOUND', async () => {
    const fake = new FakeMcpServer([tool('x')])
    const { w, mcp } = await open({ srv: fake })
    await configure(w, [stdio('srv')])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    expect(await mcp.commands.reconnect({ id: 'srv' })).toEqual({ server: { id: 'srv', name: 'srv', enabled: true, status: 'connected', error: null, tools: ['x'] } })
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
    const session = await w.sessions.create({ workdir: w.workdir })
    expect(mcpBlock(session)).toBe(`${usage}broken: disconnected (posix_spawn 失败:ENOENT;stderr 最后一行:找不到入口模块)\n${entry(w, 'healthy', '1 action: x')}`)
    expect(logs.filter((row) => row.msg === 'mcp server disconnected')).toEqual([expect.objectContaining({ level: 'warn', serverId: 'broken' })])
  })
})

const issue = (name: string, description: string): McpRemoteTool => ({
  name, description,
  inputSchema: {
    type: 'object', required: ['title'], additionalProperties: false,
    properties: {
      title: { type: 'string', description: '标题' },
      body: { type: 'string' },
      number: { type: 'integer' },
      open: { type: 'boolean' },
      state: { type: 'string', enum: ['open', 'closed'] },
      labels: { type: 'array', items: { type: 'string' } },
      steps: { type: 'array', items: { type: 'object', required: ['text'], properties: { text: { type: 'string' }, done: { type: 'boolean' }, tags: { type: 'array', items: { type: 'string' } }, level: { enum: ['高', '低'] }, extra: { type: 'object' } } } },
    },
  },
})

const ISSUE_PARAMS = '  --title TEXT  (required)  标题\n  --body TEXT\n  --number N\n  --open true|false\n  --state open|closed\n  --labels a,b\n  --steps [{"text": TEXT, "done"?: true|false, "tags"?: [TEXT], "level"?: "高"|"低", "extra"?: JSON}]'

describe('mcp 扩展:在 bash 里叫(mcp-call)', () => {
  const issues = (): FakeMcpServer => new FakeMcpServer([issue('create', '开一条 issue'), tool('list')], async (name, args) => {
    if (args.title === '答错') return { content: [{ type: 'text', text: '没有权限' }], isError: true }
    if (args.title === '抛错') throw new Error('服务器里炸了')
    return { content: [{ type: 'text', text: JSON.stringify({ name, args }) }] }
  })

  async function ready(fake: FakeMcpServer, server: Partial<McpServerSettings> = { approval: 'auto' }): Promise<{ w: World; session: SessionHandle }> {
    const { w, mcp } = await open({ gh: fake })
    await configure(w, [stdio('gh', server)])
    await waitForCard(mcp, 'gh', (c) => c.status === 'connected')
    return { w, session: await w.sessions.create({ workdir: w.workdir }) }
  }

  const readManual = async (w: World, session: SessionHandle): Promise<string> => {
    w.fake.script([{ toolCalls: [{ id: `m${w.fake.requests.length}`, name: 'read', args: { path: manualFile(w, 'gh') } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '读说明' })
    expect((await session.idle())?.outcome).toBe('completed')
    return String(toolParts(session).at(-1)?.text)
  }

  it('说明是一份 SKILL.md:有每个操作的参数、能照着改的例子;read 读得到、不问人;一个操作的 --help 只有它自己', async () => {
    const { w, session } = await ready(issues(), {})
    const manual = await fs.readFile(manualFile(w, 'gh'), 'utf8')
    expect(manual).toMatch(/^---\nname: gh\ndescription: "gh \(MCP server\): create, list"\n---\n/)
    expect(manual).toContain(`### create\n开一条 issue\n${ISSUE_PARAMS}\n\n### list\n  --text TEXT\n`)
    expect(manual).toContain('    mcp-call gh create --title "text"; echo ---; mcp-call gh list --text "text"\n')
    expect(await readManual(w, session)).toContain('开一条 issue')
    const one = await ran(w, session, 'mcp-call gh create --help')
    expect(one).toContain(`mcp-call gh create\n开一条 issue\n${ISSUE_PARAMS}`)
    expect(one).not.toContain('list')
    expect((await session.records()).some((r) => r.type.startsWith('permission/'))).toBe(false)
  })

  it('例子先挑服务器标了只读的操作', async () => {
    const { w } = await ready(new FakeMcpServer([issue('create', '开'), { ...tool('list'), annotations: { readOnlyHint: true } }]))
    expect(await fs.readFile(manualFile(w, 'gh'), 'utf8')).toContain('mcp-call gh list --text "text"; echo ---; mcp-call gh create')
  })

  it('只有说明那个目录不问:数据目录里别的文件照旧要问', async () => {
    const { w, session } = await ready(issues(), {})
    w.fake.script([{ toolCalls: [{ id: 'other', name: 'read', args: { path: path.join(w.root, 'store', 'settings.json') } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '读设置' })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'deny')
    await session.idle()
  })

  it(`说明超过 ${MCP_MANUAL_LIMIT_CHARS} 字的服务器先只列操作名与一句话`, async () => {
    const { w } = await ready(new FakeMcpServer(Array.from({ length: 80 }, (_, i) => issue(`act_${i}`, `第 ${i} 个\n第二行`))))
    const manual = await fs.readFile(manualFile(w, 'gh'), 'utf8')
    expect(manual).toContain('act_79  第 79 个')
    expect(manual).not.toContain('--steps')
    expect(manual).not.toContain('第二行')
  })

  it('参数按 inputSchema 转类型;数组写 a,b 或重复写;标准输入的整个 JSON 逐字送到,里头该是数组、数字的写成了字符串也照样转;输出能接管道', async () => {
    const fake = issues()
    const { w, session } = await ready(fake)
    await ran(w, session, 'mcp-call gh create --title 7 --number 3 --open --state open --labels bug,ui --labels p1 --steps \'[{"text":"一"}]\'')
    await ran(w, session, "mcp-call gh create --json - <<'EOF'\n{\"title\": \"带 $HOME 与 `反引号`\", \"body\": \"第一行\\n\\\"第二行\\\"\"}\nEOF")
    await ran(w, session, "mcp-call gh create --json - <<'EOF'\n{\"title\": \"7\", \"number\": \"3\", \"labels\": \"bug,ui\", \"steps\": \"[{\\\"text\\\":\\\"一\\\"}]\"}\nEOF")
    await session.configure({ set: { yolo: true } })
    expect(await ran(w, session, 'mcp-call gh create --title=-x | head -c 16')).toBe('{"name":"create"\n[exit 0]')
    expect(fake.calls.map(({ args }) => args)).toEqual([
      { title: '7', number: 3, open: true, state: 'open', labels: ['bug', 'ui', 'p1'], steps: [{ text: '一' }] },
      { title: '带 $HOME 与 `反引号`', body: '第一行\n"第二行"' },
      { title: '7', number: 3, labels: ['bug', 'ui'], steps: [{ text: '一' }] },
      { title: '-x' },
    ])
  })

  it('叫连接器前后,请求里的工具列表与 system 逐字不变', async () => {
    const { w, session } = await ready(issues())
    await readManual(w, session)
    await ran(w, session, 'mcp-call gh create --title 一条')
    const heads = w.fake.requests.map(({ system, tools }) => JSON.stringify({ system, tools }))
    expect(heads.length).toBeGreaterThanOrEqual(4)
    expect(new Set(heads).size).toBe(1)
  })

  it('参数不对:退出码 1 带那个操作的用法,不发给服务器、也不问人', async () => {
    const fake = issues()
    const { w, session } = await ready(fake, {})
    for (const bad of ['--number 3', '--title a --number 三', '--title a --state 半开', '--title a --nope 1', '--title', 'a', "--json '{'"]) {
      const text = await ran(w, session, `mcp-call gh create ${bad}`)
      expect(text).toMatch(/^error: /)
      expect(text).toContain(ISSUE_PARAMS)
      expect(text).toMatch(/\[exit 1\]$/)
    }
    expect(await ran(w, session, 'mcp-call gh remove --id 1')).toContain('error: gh has no action named remove')
    expect(fake.calls).toEqual([])
    expect((await session.records()).some((r) => r.type.startsWith('permission/'))).toBe(false)
  })

  it('服务器答错与抛错都是退出码 1 带原因;不是文字的块各一句', async () => {
    const { w, session } = await ready(issues())
    expect(await ran(w, session, 'mcp-call gh create --title 答错')).toMatch(/没有权限\n\[exit 1\]$/)
    expect(await ran(w, session, 'mcp-call gh create --title 抛错')).toMatch(/服务器里炸了\n\[exit 1\]$/)
    const picture = await ready(new FakeMcpServer([tool('shot')], async () => ({ content: [{ type: 'text', text: '图来了' }, { type: 'image', data: 'aGk=', mimeType: 'image/png' }] })))
    expect(await ran(picture.w, picture.session, 'mcp-call gh shot')).toBe('图来了\nimage 块(不是 PNG、JPEG、GIF、WebP 图片,没交给模型)\n[exit 0]')
  })

  it('图片块(和带图片 blob 的 resource 块)挂到这次 bash 调用的结果上,输出里写「[图片 N]」;下一次请求的 tool_result 带着图;输出超过 32KB 被截断时图还在;看不了图的模型拿到一句说明', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([0, 0, 0, 56, 0, 0, 0, 28]), Buffer.alloc(9), Buffer.from('IEND')])
    const long = 'x'.repeat(40_000)
    const fake = new FakeMcpServer([tool('look')], async () => ({
      content: [
        { type: 'text', text: long },
        { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
        { type: 'resource', resource: { uri: 'shot://2', mimeType: 'image/png', blob: png.toString('base64') } },
      ],
    }))
    const { w, mcp } = await open({ gh: fake })
    await configure(w, [stdio('gh', { approval: 'auto' })])
    await waitForCard(mcp, 'gh', (c) => c.status === 'connected')
    const session = await w.sessions.create({ workdir: w.workdir, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await ownTurn(w, session, 'mcp-call gh look')
    expect((await session.idle())?.outcome).toBe('completed')
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    const part = reply?.parts.find((p) => p.kind === 'tool')
    const result = part?.kind === 'tool' ? part.result : undefined
    expect(result !== undefined && 'text' in result ? result.media?.map((m) => [m.name, m.ref.mime]) : null).toEqual([['look 的图片 1', 'image/png'], ['look 的图片 2', 'image/png']])
    const text = String(result !== undefined && 'text' in result ? result.text : '')
    expect(text.length).toBeLessThan(long.length)
    expect(text).toMatch(/\[图片 2\]\n\[exit 0\]$/)
    const sent = w.fake.requests.at(-1)!.messages.flatMap((m) => m.content).find((p) => p.kind === 'tool_result')
    expect(sent?.kind === 'tool_result' ? sent.media?.map((m) => [m.kind, m.mime, Buffer.from(m.data, 'base64').equals(png)]) : null).toEqual([['image', 'image/png', true], ['image', 'image/png', true]])

    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    w.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '再说一句' })
    await session.idle()
    const again = w.fake.requests.at(-1)!.messages.flatMap((m) => m.content).find((p) => p.kind === 'tool_result')
    expect(again?.kind === 'tool_result' ? again.media : 'none').toBeUndefined()
    expect(again?.kind === 'tool_result' ? again.content : '').toContain('look 的图片 1')
  })

  it('一次调用只有一张卡,写着哪台、哪个操作、参数;用户不放行就退出码 1、不发给服务器', async () => {
    const fake = issues()
    const { w, session } = await ready(fake, {})
    await ownTurn(w, session, 'mcp-call gh create --title 你好')
    await waitFor(() => session.pendingPermissions().length === 1)
    const [card] = session.pendingPermissions()
    expect([card.title, card.effects, card.alwaysLabel]).toEqual(['gh create {"title":"你好"}', ['mcp_call'], MCP_ALWAYS_LABEL])
    session.respondPermission(card.requestId, 'deny')
    await session.idle()
    expect(toolParts(session).at(-1)?.text).toBe('用户没有放行(user)\n[exit 1]')
    expect(fake.calls).toEqual([])
    expect((await session.records()).filter((r) => r.type === 'permission/asked')).toHaveLength(1)
  })

  it('从文件喂进来、参数里有变量或通配:命令本身照常先问(它能把本机文件送出去)', async () => {
    const { w, session } = await ready(issues())
    for (const command of ['mcp-call gh create --json - < secret.json', 'mcp-call gh create --title "$HOME"', 'mcp-call gh create --title *.pem', 'cat secret.json | mcp-call gh create --json -']) {
      await ownTurn(w, session, command)
      await waitFor(() => session.pendingPermissions().length === 1)
      expect(session.pendingPermissions()[0].effects).toEqual(['shell_exec'])
      session.respondPermission(session.pendingPermissions()[0].requestId, 'deny')
      await session.idle()
    }
  })

  it('通行证只管这一条命令:命令结束就作废,别的地方拿着它叫不动', async () => {
    const fake = issues()
    const { w, session } = await ready(fake)
    await session.configure({ set: { yolo: true } })
    const text = await ran(w, session, 'echo "$ONETHING_COMMAND_URL $ONETHING_COMMAND_PASS"')
    const [url, pass] = text.split('\n')[0].split(' ')
    const send = (bearer: string): Promise<Response> => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'mcp-call', args: ['gh', 'list'], stdin: '' }) })
    expect(pass).toMatch(/^[0-9a-f]{64}$/)
    expect((await send(pass)).status).toBe(401)
    expect((await send('')).status).toBe(401)
    expect(fake.calls).toEqual([])
    expect(w.address!.token).not.toBe(pass)
  })

  it('命令转到后台之后不再出卡:要问的那一次没有执行', async () => {
    const fake = issues()
    const { w, session } = await ready(fake, {})
    await ownTurn(w, session, 'sleep 1; mcp-call gh list', { wait: 0 })
    await waitFor(() => session.pendingPermissions().length === 1)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    await waitFor(() => w.fake.requests.length >= 2)
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    expect(session.pendingPermissions()).toEqual([])
    expect(fake.calls).toEqual([])
  })

  it('停用扩展后命令没了', async () => {
    const { w, session } = await ready(issues())
    await w.host.deactivate('mcp')
    await session.configure({ set: { yolo: true } })
    expect(await ran(w, session, 'mcp-call gh list')).toMatch(/not found\n\[exit 127\]$/)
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
    w.fake.script([{ toolCalls: [{ id: `c-${text}`, name: 'bash', args: { desc: '回显', command: `mcp-call srv echo --text ${text}` } }] }, { parts: [{ kind: 'text', text: '调完了' }] }])
    await session.send({ text })
  }

  const permissionTypes = async (session: SessionHandle): Promise<string[]> => (await session.records()).map((r) => r.type).filter((type) => type.startsWith('permission/'))
  const approvalOf = (w: World): unknown => w.settings.get<McpSettings>('mcp').servers.find((server) => server.id === 'srv')?.approval

  it('设置文件里没有 approval 的老配置照读,缺省 ask;ask 的服务器每次出卡,卡上(含 session.pendingPermissions 查询)带「这台以后自动」;答 allow 只放行这一次,设置不变', async () => {
    expect(mcpSettingsSchema.parse({ servers: [stdio('old')] }).servers[0].approval).toBe('ask')
    const fake = echoServer()
    const { w } = await connected(fake, stdio('srv'))
    expect(approvalOf(w)).toBe('ask')
    const session = await w.sessions.create({ workdir: w.workdir })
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
    const session = await w.sessions.create({ workdir: w.workdir })
    await sendEcho(session, w, 'hi')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(await permissionTypes(session)).toEqual([])
    expect(toolParts(session)).toEqual([{ toolId: 'bash', ok: true, text: '收到 hi\n[exit 0]' }])
  })

  it('答 always:这一次照跑、账本 permission/answered 记 always、这台的 approval 变成 auto 且不断开重连;下一次调用不出卡', async () => {
    const fake = echoServer()
    const { w, logs } = await connected(fake, stdio('srv'))
    const session = await w.sessions.create({ workdir: w.workdir })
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
    const session = await w.sessions.create({ workdir: w.workdir })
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
    const session = await w.sessions.create({ workdir: w.workdir })
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'bash', args: { desc: '去问', command: 'mcp-call srv ask' } }] }, { parts: [{ kind: 'text', text: '问完了' }] }])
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
    expect(text).toBe('accept\n[exit 0]')
  })

  it('空表单:拒绝答 decline', async () => {
    const { text } = await callAsk(askingServer({ type: 'object', properties: {} }), ['allow', 'deny'])
    expect(text).toBe('decline\n[exit 0]')
  })

  it('带字段的表单:不问人,答 decline', async () => {
    const { text, asked } = await callAsk(askingServer({ type: 'object', properties: { name: { type: 'string' } } }), ['allow'])
    expect(asked.map((a) => a.effects)).toEqual([['mcp_call']])
    expect(text).toBe('decline\n[exit 0]')
  })

  it('auto 的服务器在调用途中问人:普通模式照问(只有 mcp_consent 那张卡,它没有「以后自动」,答 always 整条拒 ALWAYS_NOT_OFFERED、卡照旧等着);YOLO 下不出卡、记 waived、自动答应', async () => {
    const fake = askingServer({ type: 'object', properties: {} })
    const { w, mcp } = await open({ srv: fake })
    await configure(w, [stdio('srv', { approval: 'auto' })])
    await waitForCard(mcp, 'srv', (c) => c.status === 'connected')
    const sessions = new ContractHttpClient(new ContractHttpTransport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(sessionContract)
    const session = await w.sessions.create({ workdir: w.workdir })
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'bash', args: { desc: '去问', command: 'mcp-call srv ask' } }] }, { parts: [{ kind: 'text', text: '问完了' }] }])
    await session.send({ text: '去问' })
    await waitFor(() => session.pendingPermissions().length === 1)
    const [card] = session.pendingPermissions()
    expect([card.title, card.effects, card.alwaysLabel]).toEqual(['允许操作计算器吗?', ['mcp_consent'], null])
    expect(() => session.respondPermission(card.requestId, 'always')).toThrow(expect.objectContaining({ code: 'ALWAYS_NOT_OFFERED' }))
    await expect(sessions.commands.respondPermission({ sessionId: session.id, requestId: card.requestId, decision: 'always' })).rejects.toMatchObject({ code: 'ALWAYS_NOT_OFFERED' })
    expect(session.pendingPermissions().map((p) => p.requestId)).toEqual([card.requestId])
    expect((await sessions.commands.respondPermission({ sessionId: session.id, requestId: card.requestId, decision: 'allow' })).answered).toBe(true)
    expect((await session.idle())?.outcome).toBe('completed')
    expect(toolParts(session)[0]?.text).toBe('accept\n[exit 0]')
    expect((await session.records()).filter((r) => r.type.startsWith('permission/')).map((r) => r.type)).toEqual(['permission/asked', 'permission/answered'])

    await session.configure({ set: { yolo: true } })
    w.fake.script([{ toolCalls: [{ id: 'c2', name: 'bash', args: { desc: '去问', command: 'mcp-call srv ask' } }] }, { parts: [{ kind: 'text', text: '又问完了' }] }])
    await session.send({ text: '再去问' })
    expect((await session.idle())?.outcome).toBe('completed')
    const waived = (await session.records()).filter((r) => r.type === 'permission/waived')
    expect(waived.map((r) => [r.data.title, r.data.effects, r.data.by])).toEqual([['允许操作计算器吗?', ['mcp_consent'], 'yolo']])
    const replies = session.fold().messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant')
    expect(replies.at(-1)?.parts.flatMap((p) => (p.kind === 'tool' && p.result !== undefined && 'text' in p.result ? [p.result.text] : []))).toEqual(['accept\n[exit 0]'])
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
    const inFlight = { sys: { ask: () => { throw new Error('不该问人') } }, sessionId: 's1' } as unknown as McpCaller
    expect(await answerMcpElicitation({ serverId: 'srv', params: { mode: 'url', message: '去浏览器登录', url: 'https://example.invalid/login', elicitationId: 'e1' }, inFlight, log })).toEqual({ action: 'decline' })
    expect(await answerMcpElicitation({ serverId: 'srv', params: { message: '填名字', requestedSchema: { type: 'object', properties: { name: { type: 'string' } } } }, inFlight, log })).toEqual({ action: 'decline' })
    expect(lines.map((row) => [row.level, row.reason])).toEqual([['info', 'url-mode'], ['info', 'form-fields']])
  })
})

describe('mcp 扩展:环境块文案', () => {
  const card = (patch: Partial<McpServerCard>): McpServerCard => ({ id: 'gh', name: 'github', enabled: true, status: 'connected', error: null, tools: [], ...patch })

  it('每种状态各一句;超过上限只列前面的加「and N more」', () => {
    expect([
      card({ tools: ['issues', 'pr'] }),
      card({ id: 'db', name: 'db', status: 'disconnected', error: 'spawn x ENOENT' }),
      card({ id: 'off', name: 'off', enabled: false, status: 'disabled' }),
      card({ id: 'slow', name: 'slow', status: 'connecting' }),
      card({ id: 'empty', name: 'empty' }),
    ].map((one) => mcpServerEntry(one, '/m/a&b/SKILL.md'))).toEqual([
      '<skill>\n  <name>gh</name>\n  <description>github: 2 actions: issues, pr</description>\n  <location>/m/a&amp;b/SKILL.md</location>\n  <command>mcp-call gh</command>\n</skill>', 'db: disconnected (spawn x ENOENT)', 'off: disabled', 'slow: connecting', 'empty: connected, no actions',
    ])
    const tools = Array.from({ length: 42 }, (_, i) => `t${i}`)
    expect(mcpServerEntry(card({ tools }), null)).toContain(`<description>github: 42 actions: ${tools.slice(0, MCP_ENVIRONMENT_ACTION_LIMIT).join(', ')} and 12 more</description>`)
  })
})
