import { existsSync, promises as fs, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { BUILTIN_EXTENSIONS } from '../../extensions/builtin-extensions.js'
import type { Session } from '../session-commands.js'
import { buildWorld, type World } from './session-world.js'

const require = createRequire(import.meta.url)
const GOLDENS = path.join(import.meta.dirname, '../__fixtures__/prompt-v1')
const PINNED_NOW = Date.UTC(2026, 0, 15, 12)
const PINNED_ROOT = '/golden'
const AGENTS_MD = '# 项目说明\n\n先读再改,改完跑测试。\n'
const SKILL_MD = '---\nname: release-notes\ndescription: 写发版说明时用:按提交整理成用户看得懂的几条。\n---\n\n先列提交,再归类。\n'
const MCP_SET = 'mcp:golden'
const MCP_TOOL = 'mcp__golden__golden_echo'

interface Place {
  readonly w: World
  dir(name: string): Promise<string>
}

interface Scenario {
  readonly name: string
  readonly settledWhen: readonly string[]
  create(place: Place): Promise<Session>
}

const SCENARIOS: readonly Scenario[] = [
  {
    name: 'chat',
    settledWhen: [],
    create: async ({ w }) => w.sessions.create({ id: 'golden-chat', kind: 'chat' }),
  },
  {
    name: 'coding-bare',
    settledWhen: [],
    create: async ({ w, dir }) => w.sessions.create({ id: 'golden-coding', kind: 'coding', workdir: await dir('app') }),
  },
  {
    name: 'coding-project',
    settledWhen: ['先读再改,改完跑测试。', 'release-notes'],
    create: async ({ w, dir }) => {
      const workdir = await dir('app')
      await fs.writeFile(path.join(workdir, 'AGENTS.md'), AGENTS_MD)
      await fs.mkdir(path.join(workdir, '.agents/skills/release-notes'), { recursive: true })
      await fs.writeFile(path.join(workdir, '.agents/skills/release-notes/SKILL.md'), SKILL_MD)
      return w.sessions.create({ id: 'golden-coding', kind: 'coding', workdir })
    },
  },
  {
    name: 'coding-mcp-loaded',
    settledWhen: [MCP_TOOL],
    create: async ({ w, dir }) => {
      await w.settings.patch('mcp', { servers: [{ id: 'golden', transport: 'stdio', command: process.execPath, args: [await writeEchoServer(await dir('mcp'))] }] })
      const session = await w.sessions.create({ id: 'golden-coding', kind: 'coding', workdir: await dir('app') })
      await waitUntil(() => session.tools().items.some((item) => item.name === MCP_SET), `${MCP_SET} 连上并登记`)
      await session.loadTools([MCP_SET])
      return session
    },
  },
  {
    name: 'project',
    settledWhen: ['写发版说明'],
    create: async (place) => (await projectWithThread(place)).project,
  },
  {
    name: 'thread',
    settledWhen: [],
    create: async (place) => (await projectWithThread(place)).thread,
  },
  {
    name: 'channel',
    settledWhen: [],
    create: async ({ w }) => w.sessions.create({ id: 'golden-channel', kind: 'chat', channel: { id: 'wechat', peer: { kind: 'user', id: 'golden-peer', name: '小明' } } }),
  },
]

async function projectWithThread({ w, dir }: Place): Promise<{ project: Session; thread: Session }> {
  const workdir = await dir('app')
  const project = await w.sessions.create({ id: 'golden-project', kind: 'project', title: '发版', workdir })
  const thread = await w.sessions.create({ id: 'golden-thread', kind: 'coding', title: '写发版说明', workdir, parentSessionId: project.id })
  return { project, thread }
}

async function writeEchoServer(dir: string): Promise<string> {
  const script = path.join(dir, 'golden-mcp-server.cjs')
  await fs.writeFile(script, [
    `const { Server } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/server'))})`,
    `const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/server/stdio'))})`,
    "const server = new Server({ name: 'golden', version: '1.0.0' }, { capabilities: { tools: {} } })",
    "server.setRequestHandler('tools/list', async () => ({ tools: [{ name: 'golden_echo', description: '回显 text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] }))",
    "server.setRequestHandler('tools/call', async (request) => ({ content: [{ type: 'text', text: 'echo:' + request.params.arguments.text }] }))",
    'server.connect(new StdioServerTransport())',
  ].join('\n'))
  return script
}

async function waitUntil(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`十秒内没等到:${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

async function settledPreview(session: Session, settledWhen: readonly string[]): Promise<string> {
  const read = (): string => session.requestPreview().text
  const deadline = Date.now() + 10_000
  let previous = read()
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    const current = read()
    if (current === previous && settledWhen.every((piece) => current.includes(piece))) return current
    if (Date.now() > deadline) throw new Error(`十秒内没等到稳定的成品:${session.id}`)
    previous = current
  }
}

function pinMachine(text: string, root: string): string {
  const pinnedPaths = [...new Set([realpathSync(root), root])].reduce((pinned, real) => pinned.split(real).join(PINNED_ROOT), text)
  return pinnedPaths.replace(/^(cwd: .*) \([^,()]+, sh\)$/gm, '$1 (<平台>, sh)').replace(/^(host: .*, pid )\d+/gm, '$1<pid>')
}

async function productOf(scenario: Scenario): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-prompt-goldens-'))
  await fs.mkdir(path.join(root, 'home'))
  vi.stubEnv('HOME', path.join(root, 'home'))
  const w = await buildWorld({ root, extensions: [...BUILTIN_EXTENSIONS], clock: createManualClock(PINNED_NOW) })
  try {
    const dir = async (name: string): Promise<string> => {
      const made = path.join(root, 'work', name)
      await fs.mkdir(made, { recursive: true })
      return made
    }
    return pinMachine(await settledPreview(await scenario.create({ w, dir }), scenario.settledWhen), root)
  } finally {
    await w.dispose()
    await fs.rm(root, { recursive: true, force: true })
  }
}

beforeAll(() => {
  vi.stubEnv('SHELL', '/bin/sh')
  vi.stubEnv('ONETHING_NEXT_MODEL_LISTS', 'off')
  vi.stubEnv('ONETHING_NEXT_MODELS_DEV', 'off')
})

afterAll(() => {
  vi.unstubAllEnvs()
})

describe('提示词成品快照 prompt-v1(装全套内置扩展)', () => {
  for (const scenario of SCENARIOS) {
    it(`${scenario.name}:下一次请求开头那一截逐字等于 ${scenario.name}.txt(故意改的就跑 bun run next:prompt-goldens)`, async () => {
      await expect(await productOf(scenario)).toMatchFileSnapshot(path.join(GOLDENS, `${scenario.name}.txt`))
    }, 30_000)
  }

  it('提示词成品快照:五种内置 agent 的七个场景各一份 prompt-v1/<场景>.txt,逐字比对,目录里没有对不上场景的多余文件;故意改了跑 bun run next:prompt-goldens', () => {
    const files = existsSync(GOLDENS) ? readdirSync(GOLDENS).map((name) => name.replace(/\.txt$/, '')) : []
    expect(files.filter((name) => !SCENARIOS.some((scenario) => scenario.name === name))).toEqual([])
  })
})
