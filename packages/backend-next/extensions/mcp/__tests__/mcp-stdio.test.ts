import { promises as fs } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client as ContractHttpClient, Transport as ContractHttpTransport, type ContractClient } from '@onething/client-next/client-next'
import { mcpContract, type McpServerCard } from '@onething/contract/mcp'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { mcpExtension } from '../mcp-extension.js'

const require = createRequire(import.meta.url)

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

async function writeEchoServer(dir: string): Promise<{ script: string; pidFile: string }> {
  const script = path.join(dir, 'echo-mcp-server.cjs')
  const pidFile = path.join(dir, 'echo-mcp-server.pids')
  await fs.writeFile(script, [
    "const fs = require('node:fs')",
    `const { Server } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/server'))})`,
    `const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/server/stdio'))})`,
    `fs.appendFileSync(${JSON.stringify(pidFile)}, process.pid + '\\n')`,
    "const server = new Server({ name: 'echo', version: '1.0.0' }, { capabilities: { tools: {} } })",
    "server.setRequestHandler('tools/list', async () => ({ tools: [{ name: 'gate_echo', description: '回显 text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] }))",
    "server.setRequestHandler('tools/call', async (request) => ({ content: [{ type: 'text', text: 'echo:' + request.params.arguments.text }] }))",
    'server.connect(new StdioServerTransport())',
  ].join('\n'))
  return { script, pidFile }
}

async function pids(pidFile: string): Promise<number[]> {
  const text = await fs.readFile(pidFile, 'utf8').catch(() => '')
  return text.split('\n').filter(Boolean).map(Number)
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitUntil(condition: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  for (;;) {
    if (await condition()) return true
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

async function open(): Promise<{ w: World; mcp: ContractClient<typeof mcpContract> }> {
  const w = world = await buildWorld({ extensions: [mcpExtension], http: true })
  return { w, mcp: new ContractHttpClient(new ContractHttpTransport({ baseUrl: w.address!.baseUrl, token: w.address!.token })).of(mcpContract) }
}

async function card(mcp: ContractClient<typeof mcpContract>, id: string): Promise<McpServerCard | undefined> {
  return (await mcp.queries.servers({})).servers.find((c) => c.id === id)
}

describe('mcp 扩展:真 stdio 子进程', () => {
  it('SDK 起子进程连上、调用转发;子进程被杀 → 断开、操作清空;reconnect 起新子进程;停用扩展后子进程 5 秒内退', async () => {
    const { w, mcp } = await open()
    const { script, pidFile } = await writeEchoServer(w.root)
    await w.settings.patch('mcp', { servers: [{ id: 'gate', transport: 'stdio', command: process.execPath, args: [script] }] })
    expect(await waitUntil(async () => (await card(mcp, 'gate'))?.status === 'connected', 10_000)).toBe(true)
    expect((await card(mcp, 'gate'))?.tools).toEqual(['gate_echo'])

    const session = await w.sessions.create({ workdir: w.workdir })
    w.fake.script([{ toolCalls: [{ id: 'c1', name: 'bash', args: { desc: '回显', command: 'mcp-call gate gate_echo --text hi' } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '回显一下' })
    expect(await waitUntil(() => session.pendingPermissions().length === 1, 5_000)).toBe(true)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    expect(reply?.parts.find((p) => p.kind === 'tool')).toMatchObject({ toolId: 'bash', ok: true, result: { text: 'echo:hi\n[exit 0]' } })

    const [first] = await pids(pidFile)
    process.kill(first, 'SIGKILL')
    expect(await waitUntil(async () => (await card(mcp, 'gate'))?.status === 'disconnected', 5_000)).toBe(true)
    expect(await card(mcp, 'gate')).toMatchObject({ status: 'disconnected', error: expect.stringContaining('连接断了'), tools: [] })
    expect(session.task().memory.turn.find((block) => block.key === 'mcp')?.text).toMatch(/\ngate: disconnected \(连接断了/)

    expect((await mcp.commands.reconnect({ id: 'gate' })).server).toMatchObject({ status: 'connected', tools: ['gate_echo'] })
    const second = (await pids(pidFile))[1]
    expect(second !== undefined && second !== first && alive(second)).toBe(true)
    const stoppedAt = Date.now()
    await w.host.deactivate('mcp')
    expect(await waitUntil(() => !alive(second), 5_000)).toBe(true)
    expect(Date.now() - stoppedAt).toBeLessThan(5_000)
  }, 30_000)

  it('连不上的服务器(命令不存在):卡片 disconnected 带原因、不抛,别的服务器照连', async () => {
    const { w, mcp } = await open()
    const { script } = await writeEchoServer(w.root)
    await w.settings.patch('mcp', { servers: [
      { id: 'broken', transport: 'stdio', command: path.join(w.root, 'no-such-mcp-server') },
      { id: 'gate', transport: 'stdio', command: process.execPath, args: [script] },
    ] })
    expect(await waitUntil(async () => (await card(mcp, 'gate'))?.status === 'connected' && (await card(mcp, 'broken'))?.status === 'disconnected', 10_000)).toBe(true)
    expect(await card(mcp, 'broken')).toMatchObject({ status: 'disconnected', error: expect.stringContaining('ENOENT'), tools: [] })
    const session = await w.sessions.create({ workdir: w.workdir })
    expect(session.task().memory.turn.find((block) => block.key === 'mcp')?.text).toMatch(/\nbroken: disconnected \(.*ENOENT.*\)\n<skill>\n  <name>gate<\/name>\n  <description>gate: 1 action: gate_echo<\/description>\n  <location>.*\/gate\/SKILL\.md<\/location>/)
  }, 30_000)
})
