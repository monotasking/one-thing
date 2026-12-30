import { promises as fs, readFileSync } from 'node:fs'
import { READS_HANDLES_ONLY } from '@onething/contract/stages'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { createStderrLogger } from '@onething/backend-next/logging'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { agentContract, type AgentKind } from '@onething/contract/agent'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { threadsExtension } from '../../threads/threads-extension.js'
import { BUILTIN_AGENT_TEXTS, builtinAgents } from '../agent-builtin-definitions.js'
import { parseAgentFile, type AgentDefinition } from '../agent-definition.js'
import { agentExtension } from '../agent-extension.js'
import { agentKindOf, selectAgent } from '../agent-selection.js'
import { migrateAgentSettings } from '../agent-settings.js'

const builtinTextFile = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').trimEnd()
const BUILTIN_AGENTS = builtinAgents({ get: builtinTextFile, section: () => { throw new Error('内置 agent 不读分节') }, sectionKeys: () => [] })
const CHAT_INSTRUCTIONS = builtinTextFile(BUILTIN_AGENT_TEXTS.chat)
const CODING_INSTRUCTIONS = builtinTextFile(BUILTIN_AGENT_TEXTS.coding)
const PROJECT_INSTRUCTIONS = builtinTextFile(BUILTIN_AGENT_TEXTS.project)
const THREAD_INSTRUCTIONS = builtinTextFile(BUILTIN_AGENT_TEXTS.thread)
const CHANNEL_INSTRUCTIONS = builtinTextFile(BUILTIN_AGENT_TEXTS.channel)

let root: string
let backend: Backend
let client: Client
let fake: FakeProviderExports['provider']
let logLines: string[]
const agentsDir = () => path.join(root, 'store', 'ext', 'agent', 'truth')
const settingsFile = () => path.join(root, 'store', 'settings.json')
const PROJECT_REQUEST_TOOLS = ['read', 'stop', 'thread_open', 'write']
const CODING_TOOLS = ['bash', 'edit', 'read', 'stop', 'write']
const ALL_KINDS = ['chat', 'coding', 'project', 'thread', 'channel']
const warnings = (msg: string): Record<string, unknown>[] => logLines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.level === 'warn' && row.msg === msg)
async function assemble(): Promise<void> {
  logLines = []
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, agentExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, log: createStderrLogger('test', (line) => { logLines.push(line) }) })
  fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
  const address = backend.address()!
  client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
}
async function waitForSettingsVersion(version: number): Promise<void> {
  for (let i = 0; i < 100 && JSON.parse(await fs.readFile(settingsFile(), 'utf8')).agent.version !== version; i++) await new Promise((resolve) => setTimeout(resolve, 10))
}
async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(condition()).toBe(true)
}
describe('agent 定义扩展', () => {
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-agent-'))
    await fs.mkdir(agentsDir(), { recursive: true })
    await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nprovider: fake\nmodel: fake-counted\ntools: read, write\n---\n你是写代码的助手,只改要改的那几行。\n')
    await assemble()
  })
  afterEach(async () => {
    await backend.dispose()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('两只内置缺省:coding 会话 system 以编码规矩开头、请求的工具是 local 集合 bash / edit / read / stop / write;chat 会话 system 就是聊天规矩、请求只带 read(只能读 #号)', async () => {
    const coding = await backend.sessions.create({ workdir: root })
    expect(coding.task().settings.tools).toEqual(CODING_TOOLS)
    expect(coding.task().memory.system.map((s) => [s.id, s.text, s.order])).toEqual([['agent', CODING_INSTRUCTIONS, -100]])
    await coding.send({ text: '看看仓库' })
    await coding.idle()
    expect(fake.requests[0].system.startsWith(`${CODING_INSTRUCTIONS}\n\n<tool-usage>\n[bash]\n`)).toBe(true)
    expect(fake.requests[0].tools.map((t) => t.name)).toEqual(CODING_TOOLS)

    const chat = await backend.sessions.create({})
    expect(chat.task().identity.kind).toBe('chat')
    expect(chat.task().settings.tools).toEqual(['read'])
    await chat.send({ text: '你好' })
    await chat.idle()
    expect(fake.requests[1].system.startsWith(`${CHAT_INSTRUCTIONS}\n\n<tool-usage>\n[read]\n`)).toBe(true)
    expect(fake.requests[1].tools.map((t) => t.name)).toEqual(['read'])
    expect([chat.task().settings.flags[READS_HANDLES_ONLY], coding.task().settings.flags[READS_HANDLES_ONLY]]).toEqual([true, undefined])
  })

  it('chat 会话的 read 读得到 #号、读不了文件;选了工作目录之后读文件与跑命令都行,对话还在', async () => {
    const file = path.join(root, 'note.txt')
    await fs.writeFile(file, '文件里的字')
    const chat = await backend.sessions.create({})
    const resultOf = async (tool: string, args: Record<string, unknown>): Promise<string> => {
      const id = `t${chat.fold().messages.length}`
      fake.script([{ toolCalls: [{ id, name: tool, args }] }, { parts: [{ kind: 'text', text: '好' }] }])
      await chat.send({ text: '读一下' })
      await chat.idle()
      const results = (await chat.records()).filter((record) => record.type === 'toolCall/result')
      return JSON.stringify(results[results.length - 1])
    }
    expect(await resultOf('read', { path: '#0' })).toContain('读一下')
    expect(await resultOf('read', { path: file })).toContain('只能读 #号')
    await chat.configure({ set: { workdir: root } })
    expect(chat.task().settings.tools).toEqual(CODING_TOOLS)
    expect(await resultOf('read', { path: 'note.txt' })).toContain('文件里的字')
    expect(chat.fold().messages.filter((message) => message.role === 'user')).toHaveLength(3)
  })

  it('agent.list 先列五只内置(builtin 为真、file 为空、带模型拿到的指令原文)再列目录里的;五格 active 都是 null;没装 threads 扩展时 project 集合进 unknown', async () => {
    expect(await client.of(agentContract).queries.list({})).toEqual({
      dir: agentsDir(),
      active: { chat: null, coding: null, project: null, thread: null, channel: null },
      agents: [
        { name: 'chat', builtin: true, file: null, kinds: ['chat'], providerId: null, modelId: null, thinking: null, skills: null, tools: ['read', 'web_search', 'web_fetch', 'browser', 'deep_search', 'automation_propose'], unknown: ['automation_propose', 'browser', 'deep_search', 'web_fetch', 'web_search'], instructions: CHAT_INSTRUCTIONS, problems: [] },
        { name: 'coding', builtin: true, file: null, kinds: ['coding'], providerId: null, modelId: null, thinking: null, skills: null, tools: ['local', 'project', 'web_search', 'web_fetch', 'browser', 'deep_search', 'automation_propose'], unknown: ['automation_propose', 'browser', 'deep_search', 'project', 'web_fetch', 'web_search'], instructions: CODING_INSTRUCTIONS, problems: [] },
        { name: 'project', builtin: true, file: null, kinds: ['project'], providerId: null, modelId: null, thinking: null, skills: null, tools: ['project', 'read', 'write', 'stop', 'web_search', 'web_fetch', 'browser', 'deep_search', 'automation_propose'], unknown: ['automation_propose', 'browser', 'deep_search', 'project', 'web_fetch', 'web_search'], instructions: PROJECT_INSTRUCTIONS, problems: [] },
        { name: 'thread', builtin: true, file: null, kinds: ['thread'], providerId: null, modelId: null, thinking: null, skills: null, tools: ['local', 'web_search', 'web_fetch', 'browser', 'deep_search'], unknown: ['browser', 'deep_search', 'web_fetch', 'web_search'], instructions: THREAD_INSTRUCTIONS, problems: [] },
        { name: 'channel', builtin: true, file: null, kinds: ['channel'], providerId: null, modelId: null, thinking: null, skills: null, tools: ['project', 'read', 'write', 'stop', 'web_search', 'web_fetch', 'deep_search'], unknown: ['deep_search', 'project', 'web_fetch', 'web_search'], instructions: CHANNEL_INSTRUCTIONS, problems: [] },
        { name: 'coder', builtin: false, file: path.join(agentsDir(), 'coder.md'), kinds: ALL_KINDS, providerId: 'fake', modelId: 'fake-counted', thinking: null, skills: null, tools: ['read', 'write'], unknown: [], instructions: '你是写代码的助手,只改要改的那几行。', problems: [] },
      ],
    })
  })

  it('agent.forSession:会话按种类定出那一格,答那一格此刻用的那只(内置的 builtin 为真);激活了目录里的就答它', async () => {
    const agent = client.of(agentContract)
    const coding = await backend.sessions.create({ workdir: root })
    const chat = await backend.sessions.create({})
    expect(await agent.queries.forSession({ sessionId: coding.id })).toEqual({ kind: 'coding', name: 'coding', builtin: true })
    expect(await agent.queries.forSession({ sessionId: chat.id })).toEqual({ kind: 'chat', name: 'chat', builtin: true })
    await agent.commands.activate({ kind: 'coding', name: 'coder' })
    expect(await agent.queries.forSession({ sessionId: coding.id })).toEqual({ kind: 'coding', name: 'coder', builtin: false })
    await expect(agent.queries.forSession({ sessionId: 'ghost' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })

  it('激活到 coding 那一格的 agent 决定模型、system 开头一段与工具面;会话账本里定了模型的优先;那一格传 null 回到内置 coding;新文件靠 reload,改文件自动重读', async () => {
    const agent = client.of(agentContract)
    await expect(agent.commands.activate({ kind: 'coding', name: 'nope' })).rejects.toMatchObject({ code: 'AGENT_NOT_FOUND' })
    expect(await agent.commands.activate({ kind: 'coding', name: 'coder' })).toEqual({ active: { chat: null, coding: 'coder', project: null, thread: null, channel: null } })

    const session = await backend.sessions.create({ workdir: root })
    const environment = session.task()
    expect([environment.settings.providerId, environment.settings.modelId]).toEqual(['fake', 'fake-counted'])
    expect(environment.settings.tools).toEqual(['read', 'write'])
    expect(environment.memory.system.map((s) => [s.id, s.text])).toEqual([['agent', '你是写代码的助手,只改要改的那几行。']])
    await session.send({ text: '你好' })
    await session.idle()
    expect(fake.requests[0]?.system.startsWith('你是写代码的助手')).toBe(true)
    expect(fake.requests[0]?.tools.map((t) => t.name)).toEqual(['read', 'write'])
    expect(fake.requests[0]?.modelId).toBe('fake-counted')
    expect((await backend.sessions.create({})).task().memory.system.map((s) => s.text)).toEqual([CHAT_INSTRUCTIONS])

    const pinned = await backend.sessions.create({ workdir: root, settings: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    expect(pinned.task().settings.modelId).toBe('fake-1')
    expect(pinned.task().memory.system).toHaveLength(1)

    expect(await agent.commands.activate({ kind: 'coding', name: null })).toEqual({ active: { chat: null, coding: null, project: null, thread: null, channel: null } })
    const plain = await backend.sessions.create({ workdir: root })
    expect(plain.task().settings.modelId).toBe('fake-1')
    expect(plain.task().settings.tools).toEqual(CODING_TOOLS)
    expect(plain.task().memory.system.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])

    const fileCards = async () => (await agent.queries.list({})).agents.filter((a) => !a.builtin)
    await fs.writeFile(path.join(agentsDir(), 'writer.md'), '---\nmodel: fake-1\n---\n你是写作助手。\n')
    expect((await fileCards()).map((a) => a.name)).toEqual(['coder'])
    expect((await agent.commands.reload({})).agents.filter((a) => !a.builtin).map((a) => [a.name, a.providerId, a.modelId, a.tools])).toEqual([['coder', 'fake', 'fake-counted', ['read', 'write']], ['writer', null, 'fake-1', null]])

    while ((await fileCards()).find((a) => a.name === 'coder')?.instructions !== '改过的指令。') {
      await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nmodel: fake-counted\n---\n改过的指令。\n')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect((await fileCards()).find((a) => a.name === 'coder')).toMatchObject({ providerId: null, tools: null, instructions: '改过的指令。' })
  }, 30_000)

  it('会话自己选 agent 压过空间的缺省;自己写的指令只换掉那一段;agent 带的模型、思考、skill 与工具是预设,会话自己填的优先', async () => {
    await fs.writeFile(path.join(agentsDir(), 'thinker.md'), '---\nname: thinker\nprovider: fake\nmodel: fake-counted\nthinking: high\nskills: review\ntools: read\n---\n你先想清楚。\n')
    await fs.writeFile(path.join(agentsDir(), 'talker.md'), '---\nname: talker\nkind: chat\n---\n你是陪聊的。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    await agent.commands.activate({ kind: 'coding', name: 'coder' })
    const session = await backend.sessions.create({ workdir: root, settings: { agent: 'thinker' } })
    const rowOf = (key: string) => session.settingRows().find((row) => row.key === key)
    expect(session.task().settings).toMatchObject({ modelId: 'fake-counted', thinking: 'high', tools: ['read'] })
    expect([rowOf('agent')?.source.kind, rowOf('thinking')?.source]).toEqual(['own', { kind: 'preset', label: 'agent thinker 带的' }])
    expect(await agent.queries.forSession({ sessionId: session.id })).toEqual({ kind: 'coding', name: 'thinker', builtin: false })

    await session.configure({ set: { thinking: 'low', tools: ['write'], system: '只说重点。' } })
    expect(session.task().settings).toMatchObject({ thinking: 'low', tools: ['write'] })
    expect(session.task().memory.system.map((segment) => segment.text)).toEqual(['只说重点。'])

    await session.configure({ clear: ['agent', 'thinking', 'tools', 'system'] })
    expect([rowOf('agent')?.value, rowOf('agent')?.source.label]).toEqual(['coder', '空间的缺省'])
    expect(session.task().settings.tools).toEqual(['read', 'write'])

    await session.configure({ set: { agent: 'coding' } })
    expect(session.task().memory.system.map((segment) => segment.text)).toEqual([CODING_INSTRUCTIONS])
    await expect(session.configure({ set: { agent: 'nope' } })).rejects.toMatchObject({ code: 'AGENT_NOT_FOUND' })
    await expect(session.configure({ set: { agent: 'talker' } })).rejects.toMatchObject({ code: 'AGENT_KIND_MISMATCH' })
    await expect(session.configure({ set: { system: '  ' } })).rejects.toMatchObject({ code: 'SETTING_INVALID' })
  })

  it('会话选的那只 agent 的文件没了:回到空间的缺省,那一行写明原因', async () => {
    const file = path.join(agentsDir(), 'gone.md')
    await fs.writeFile(file, '---\nname: gone\n---\n马上没了。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    const session = await backend.sessions.create({ workdir: root, settings: { agent: 'gone' } })
    expect(session.task().memory.system.map((segment) => segment.text)).toEqual(['马上没了。'])
    await fs.rm(file)
    await agent.commands.reload({})
    expect(session.task().memory.system.map((segment) => segment.text)).toEqual([CODING_INSTRUCTIONS])
    expect(session.settingRows().find((row) => row.key === 'agent')).toMatchObject({ value: 'coding', source: { kind: 'default' }, note: '会话自己填的 gone 用不了:目录里没有这个文件了' })
  })

  it('tools 一行是挑选:集合名与工具 id 混写,展开去重按 id 排;挑了登记表里没有的不进面、卡片的 unknown 列出来;不写 kind 的哪一格都能激活,工具面不看会话种类', async () => {
    await fs.writeFile(path.join(agentsDir(), 'picker.md'), '---\nname: picker\ntools: write, local, ghost\n---\n挑工具的助手。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    expect((await agent.queries.list({})).agents.find((a) => a.name === 'picker')).toMatchObject({ kinds: ALL_KINDS, tools: ['write', 'local', 'ghost'], unknown: ['ghost'] })
    expect(await agent.commands.activate({ kind: 'coding', name: 'picker' })).toEqual({ active: { chat: null, coding: 'picker', project: null, thread: null, channel: null } })
    expect(await agent.commands.activate({ kind: 'chat', name: 'picker' })).toEqual({ active: { chat: 'picker', coding: 'picker', project: null, thread: null, channel: null } })

    const coding = await backend.sessions.create({ workdir: root })
    expect(coding.task().settings.tools).toEqual(['bash', 'edit', 'read', 'stop', 'write'])
    await coding.send({ text: '你好' })
    await coding.idle()
    expect(fake.requests[0].tools.map((t) => t.name)).toEqual(['bash', 'edit', 'read', 'stop', 'write'])
    expect((await backend.sessions.create({})).task().settings.tools).toEqual(['bash', 'edit', 'read', 'stop', 'write'])
    expect(warnings('picked tools are not registered').at(-1)).toMatchObject({ from: 'agent picker 带的', unknown: ['ghost'] })
  })

  it('kind: chat 的 agent 激活到 coding 那一格:AGENT_KIND_MISMATCH,设置不动;激活到 chat 那一格照常,只换 chat 会话', async () => {
    await fs.writeFile(path.join(agentsDir(), 'talker.md'), '---\nname: talker\nkind: chat\n---\n你是陪聊的。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    expect((await agent.queries.list({})).agents.find((a) => a.name === 'talker')).toMatchObject({ kinds: ['chat'], tools: null, unknown: [], problems: [] })
    await expect(agent.commands.activate({ kind: 'coding', name: 'talker' })).rejects.toMatchObject({ code: 'AGENT_KIND_MISMATCH' })
    expect((await agent.queries.list({})).active).toEqual({ chat: null, coding: null, project: null, thread: null, channel: null })
    expect(await agent.commands.activate({ kind: 'chat', name: 'talker' })).toEqual({ active: { chat: 'talker', coding: null, project: null, thread: null, channel: null } })

    expect((await backend.sessions.create({})).task().memory.system.map((s) => s.text)).toEqual(['你是陪聊的。'])
    expect((await backend.sessions.create({ workdir: root })).task().memory.system.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
  })

  it('用户定义不写 tools 沿用这种会话内置那只的挑选:kind: chat 的激活到 chat 那一格,请求只带 read、也只能读 #号;不写 kind 也不写 tools 的激活到 coding 那一格,请求的工具是 local 与 deliver', async () => {
    await fs.writeFile(path.join(agentsDir(), 'talker.md'), '---\nname: talker\nkind: chat\n---\n你是陪聊的。\n')
    await fs.writeFile(path.join(agentsDir(), 'bare.md'), '只有正文的编码助手。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    await agent.commands.activate({ kind: 'chat', name: 'talker' })
    await agent.commands.activate({ kind: 'coding', name: 'bare' })

    const chat = await backend.sessions.create({})
    expect(chat.task().settings.tools).toEqual(['read'])
    await chat.send({ text: '你好' })
    await chat.idle()
    expect(fake.requests[0].system.startsWith('你是陪聊的。\n\n<tool-usage>\n[read]\n')).toBe(true)
    expect(fake.requests[0].tools.map((t) => t.name)).toEqual(['read'])
    expect(chat.task().settings.flags[READS_HANDLES_ONLY]).toBe(true)
    await fs.writeFile(path.join(agentsDir(), 'reader.md'), '---\nname: reader\nkind: chat\ntools: read\n---\n你帮忙读文件。\n')
    await agent.commands.reload({})
    await agent.commands.activate({ kind: 'chat', name: 'reader' })
    await waitFor(() => chat.task().settings.values.agent === 'reader')
    expect(chat.task().settings.flags[READS_HANDLES_ONLY]).toBeUndefined()

    const coding = await backend.sessions.create({ workdir: root })
    await coding.send({ text: '看看仓库' })
    await coding.idle()
    expect(fake.requests[1].system.startsWith('只有正文的编码助手。\n\n<tool-usage>\n')).toBe(true)
    expect(fake.requests[1].tools.map((t) => t.name)).toEqual(CODING_TOOLS)
  })

  it('定义有问题(kind 里有不认识的词):卡片的 problems 列出来,哪一格都激活不了(AGENT_INVALID,消息就是那几条问题),设置不动', async () => {
    await fs.writeFile(path.join(agentsDir(), 'typo.md'), '---\nname: typo\nkind: codign\n---\n拼错了。\n')
    await fs.writeFile(path.join(agentsDir(), 'later.md'), '---\nname: later\nkind: chat, room\n---\n以后的种类。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    const cards = (await agent.queries.list({})).agents
    expect(cards.find((a) => a.name === 'typo')).toMatchObject({ kinds: [], problems: ['kind 不认识:codign'] })
    expect(cards.find((a) => a.name === 'later')).toMatchObject({ kinds: ['chat'], problems: ['kind 不认识:room'] })
    await expect(agent.commands.activate({ kind: 'coding', name: 'typo' })).rejects.toMatchObject({ code: 'AGENT_INVALID', message: expect.stringContaining('kind 不认识:codign') })
    await expect(agent.commands.activate({ kind: 'chat', name: 'later' })).rejects.toMatchObject({ code: 'AGENT_INVALID', message: expect.stringContaining('kind 不认识:room') })
    expect((await agent.queries.list({})).active).toEqual({ chat: null, coding: null, project: null, thread: null, channel: null })
  })

  it('用户文件与内置同名(chat.md 不写 name、other.md 写 name: coding):卡片名字改用文件名、problems 记「与内置 agent 同名」,list 里没有两张同名卡;激活它答 AGENT_INVALID,按内置的名字找答 AGENT_NOT_FOUND', async () => {
    await fs.writeFile(path.join(agentsDir(), 'chat.md'), '想盖掉内置 chat。\n')
    await fs.writeFile(path.join(agentsDir(), 'other.md'), '---\nname: coding\nkind: coding\n---\n也撞名。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    const cards = (await agent.queries.list({})).agents
    const names = cards.map((a) => a.name)
    expect(new Set(names).size).toBe(names.length)
    expect(cards.find((a) => a.file === path.join(agentsDir(), 'chat.md'))).toMatchObject({ name: 'chat.md', builtin: false, problems: ['与内置 agent 同名:chat'] })
    expect(cards.find((a) => a.file === path.join(agentsDir(), 'other.md'))).toMatchObject({ name: 'other.md', builtin: false, problems: ['与内置 agent 同名:coding'] })
    expect(cards.filter((a) => a.name === 'chat' || a.name === 'coding').map((a) => a.builtin)).toEqual([true, true])
    await expect(agent.commands.activate({ kind: 'chat', name: 'chat.md' })).rejects.toMatchObject({ code: 'AGENT_INVALID', message: expect.stringContaining('与内置 agent 同名:chat') })
    await expect(agent.commands.activate({ kind: 'chat', name: 'chat' })).rejects.toMatchObject({ code: 'AGENT_NOT_FOUND' })
    expect((await agent.queries.list({})).active).toEqual({ chat: null, coding: null, project: null, thread: null, channel: null })
  })

  it('激活的那只后来 kind 不再含这一格、有了问题、文件没了:回退内置那只,每次环境重算记一行 warn 写明哪只与原因', async () => {
    const agent = client.of(agentContract)
    await agent.commands.activate({ kind: 'coding', name: 'coder' })
    expect((await backend.sessions.create({ workdir: root })).task().settings.tools).toEqual(['read', 'write'])
    const fellBack = 'active agent is not usable, using the next one'
    expect(warnings(fellBack)).toEqual([])

    await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nkind: chat\ntools: read, write\n---\n你是写代码的助手。\n')
    await agent.commands.reload({})
    const mismatched = await backend.sessions.create({ workdir: root })
    expect(mismatched.task().memory.system.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    expect(mismatched.task().settings.tools).toEqual(CODING_TOOLS)
    expect(warnings(fellBack).at(-1)).toMatchObject({ kind: 'coding', agent: 'coder', reason: 'kind-mismatch' })

    await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nkind: coding, codign\n---\n你是写代码的助手。\n')
    await agent.commands.reload({})
    expect((await backend.sessions.create({ workdir: root })).task().memory.system.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    expect(warnings(fellBack).at(-1)).toMatchObject({ kind: 'coding', agent: 'coder', reason: 'invalid' })

    await fs.rm(path.join(agentsDir(), 'coder.md'))
    await agent.commands.reload({})
    expect((await backend.sessions.create({ workdir: root })).task().memory.system.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    expect(warnings(fellBack).at(-1)).toMatchObject({ kind: 'coding', agent: 'coder', reason: 'missing' })
    expect((await agent.queries.list({})).active).toEqual({ chat: null, coding: 'coder', project: null, thread: null, channel: null })
  })

  it('换 coding 那一格的 agent:正在跑的一轮工具面与 system 不变,下一轮才换', async () => {
    fake.script([
      { toolCalls: [{ id: 'w1', name: 'write', args: { path: '../out.txt', content: 'x' } }] },
      { parts: [{ kind: 'text', text: '写好了' }] },
      { parts: [{ kind: 'text', text: '好' }] },
    ])
    const agent = client.of(agentContract)
    const workdir = path.join(root, 'work')
    await fs.mkdir(workdir)
    const session = await backend.sessions.create({ workdir })
    await session.send({ text: '写个文件' })
    await waitFor(() => session.pendingPermissions().length === 1)
    await agent.commands.activate({ kind: 'coding', name: 'coder' })
    expect(session.task().settings.tools).toEqual(['read', 'write'])
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(fake.requests.map((r) => r.tools.map((t) => t.name))).toEqual([CODING_TOOLS, CODING_TOOLS])
    expect(fake.requests.every((r) => r.system.startsWith(CODING_INSTRUCTIONS))).toBe(true)

    await session.send({ text: '再说一句' })
    await session.idle()
    expect(fake.requests[2].tools.map((t) => t.name)).toEqual(['read', 'write'])
    expect(fake.requests[2].system.startsWith('你是写代码的助手')).toBe(true)
  })

  it('设置迁移:版本 1 的 active 一个名字读出来是 chat 与 coding 两格相同的名字、project / thread / channel 为 null,文件改写成版本 4;null 迁成五格 null', async () => {
    await backend.dispose()
    await fs.writeFile(settingsFile(), JSON.stringify({ agent: { version: 1, value: { active: 'coder' } } }))
    await assemble()
    expect(backend.settings.get('agent', 'default')).toEqual({ active: { chat: 'coder', coding: 'coder', project: null, thread: null, channel: null } })
    expect((await client.of(agentContract).queries.list({})).active).toEqual({ chat: 'coder', coding: 'coder', project: null, thread: null, channel: null })
    expect((await backend.sessions.create({})).task().settings.tools).toEqual(['read', 'write'])
    await waitForSettingsVersion(4)
    expect(JSON.parse(await fs.readFile(settingsFile(), 'utf8')).agent).toEqual({ version: 4, value: { active: { chat: 'coder', coding: 'coder', project: null, thread: null, channel: null } } })
    expect(migrateAgentSettings({ active: null }, 1)).toEqual({ active: { chat: null, coding: null, project: null, thread: null, channel: null } })
  })

  it('设置迁移:版本 2 的两格照旧、project / thread / channel 补 null;版本 3 的四格照旧、channel 补 null,文件改写成版本 4;版本 4 原样', async () => {
    await backend.dispose()
    await fs.writeFile(settingsFile(), JSON.stringify({ agent: { version: 2, value: { active: { chat: 'coder', coding: null } } } }))
    await assemble()
    expect(backend.settings.get('agent', 'default')).toEqual({ active: { chat: 'coder', coding: null, project: null, thread: null, channel: null } })
    expect((await backend.sessions.create({})).task().settings.tools).toEqual(['read', 'write'])
    expect((await backend.sessions.create({ workdir: root })).task().memory.system.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    await waitForSettingsVersion(4)
    expect(JSON.parse(await fs.readFile(settingsFile(), 'utf8')).agent).toEqual({ version: 4, value: { active: { chat: 'coder', coding: null, project: null, thread: null, channel: null } } })
    await backend.dispose()
    await fs.writeFile(settingsFile(), JSON.stringify({ agent: { version: 3, value: { active: { chat: null, coding: 'coder', project: 'lead', thread: 'worker' } } } }))
    await assemble()
    expect(backend.settings.get('agent', 'default')).toEqual({ active: { chat: null, coding: 'coder', project: 'lead', thread: 'worker', channel: null } })
    await waitForSettingsVersion(4)
    expect(JSON.parse(await fs.readFile(settingsFile(), 'utf8')).agent.value.active).toEqual({ chat: null, coding: 'coder', project: 'lead', thread: 'worker', channel: null })
    const current = { active: { chat: null, coding: null, project: 'lead', thread: 'worker', channel: 'relay' } }
    expect(migrateAgentSettings(current, 4)).toBe(current)
  })

  it('agentKindOf:渠道会话(channel 不为空)不论种类 → channel;project 会话 → project;带父的 coding 会话 → thread;不带父的 coding 与 chat 照会话种类', () => {
    const channel = { id: 'im', peer: { kind: 'user' as const, id: 'p1' } }
    expect(agentKindOf({ kind: 'chat', parentId: null, channel })).toBe('channel')
    expect(agentKindOf({ kind: 'coding', parentId: null, channel })).toBe('channel')
    expect(agentKindOf({ kind: 'project', parentId: null, channel: null })).toBe('project')
    expect(agentKindOf({ kind: 'coding', parentId: 'p1', channel: null })).toBe('thread')
    expect(agentKindOf({ kind: 'coding', parentId: null, channel: null })).toBe('coding')
    expect(agentKindOf({ kind: 'chat', parentId: null, channel: null })).toBe('chat')
  })

  it('selectAgent:那一格有名字、定义在、没问题、kind 含这一格才用它,不写 tools 沿用内置那只的挑选;否则用内置那只并说明回退原因', () => {
    const mine: AgentDefinition = { name: 'mine', file: '/x/mine.md', kinds: ['coding'], providerId: null, modelId: null, thinking: null, skills: null, tools: null, instructions: '我的', problems: [] }
    const broken: AgentDefinition = { ...mine, name: 'broken', problems: ['kind 不认识:x'] }
    const files = new Map([['mine', mine], ['broken', broken]])
    const pick = (kind: AgentKind, name: string | null) => selectAgent({ kind, own: null, active: { chat: null, coding: null, project: null, thread: null, channel: null, [kind]: name }, files, builtins: BUILTIN_AGENTS })
    const codingPick = ['local', 'project', 'web_search', 'web_fetch', 'browser', 'deep_search', 'automation_propose']
    const threadPick = ['local', 'web_search', 'web_fetch', 'browser', 'deep_search']
    expect(pick('coding', 'mine')).toEqual({ definition: mine, tools: codingPick, from: 'space', refusedOwn: null, fallback: null })
    expect(pick('coding', null)).toEqual({ definition: BUILTIN_AGENTS.coding, tools: codingPick, from: 'builtin', refusedOwn: null, fallback: null })
    expect(pick('chat', 'mine')).toEqual({ definition: BUILTIN_AGENTS.chat, tools: ['read', 'web_search', 'web_fetch', 'browser', 'deep_search', 'automation_propose'], from: 'builtin', refusedOwn: null, fallback: { name: 'mine', reason: 'kind-mismatch' } })
    expect(pick('coding', 'broken')).toEqual({ definition: BUILTIN_AGENTS.coding, tools: codingPick, from: 'builtin', refusedOwn: null, fallback: { name: 'broken', reason: 'invalid' } })
    expect(pick('coding', 'gone')).toEqual({ definition: BUILTIN_AGENTS.coding, tools: codingPick, from: 'builtin', refusedOwn: null, fallback: { name: 'gone', reason: 'missing' } })
    expect(pick('thread', null)).toEqual({ definition: BUILTIN_AGENTS.thread, tools: threadPick, from: 'builtin', refusedOwn: null, fallback: null })
    expect(pick('thread', 'mine')).toEqual({ definition: BUILTIN_AGENTS.thread, tools: threadPick, from: 'builtin', refusedOwn: null, fallback: { name: 'mine', reason: 'kind-mismatch' } })
    expect(pick('project', null)).toEqual({ definition: BUILTIN_AGENTS.project, tools: ['project', 'read', 'write', 'stop', 'web_search', 'web_fetch', 'browser', 'deep_search', 'automation_propose'], from: 'builtin', refusedOwn: null, fallback: null })
    expect(pick('channel', null)).toEqual({ definition: BUILTIN_AGENTS.channel, tools: ['project', 'read', 'write', 'stop', 'web_search', 'web_fetch', 'deep_search'], from: 'builtin', refusedOwn: null, fallback: null })
    expect(pick('channel', 'mine')).toEqual({ definition: BUILTIN_AGENTS.channel, tools: ['project', 'read', 'write', 'stop', 'web_search', 'web_fetch', 'deep_search'], from: 'builtin', refusedOwn: null, fallback: { name: 'mine', reason: 'kind-mismatch' } })
  })

  it('parseAgentFile:没有 frontmatter 时名字取文件名、全文是指令、五种都能用;字段缺省为空;tools 与 kind 逗号分开,kind 里不认识的词进 problems', () => {
    expect(parseAgentFile('/x/plain.md', '只有正文')).toEqual({ name: 'plain', file: '/x/plain.md', kinds: ALL_KINDS, providerId: null, modelId: null, thinking: null, skills: null, tools: null, instructions: '只有正文', problems: [] })
    expect(parseAgentFile('/x/a.md', '---\nname: 助手\nkind: Coding\ntools: read , bash,\n---\n\n正文\n')).toMatchObject({ name: '助手', kinds: ['coding'], tools: ['read', 'bash'], instructions: '正文', problems: [] })
    expect(parseAgentFile('/x/b.md', '---\nkind: coding, chat, room\n---\n正文')).toMatchObject({ kinds: ['chat', 'coding'], problems: ['kind 不认识:room'] })
    expect(parseAgentFile('/x/e.md', '---\nkind: Thread, project\n---\n正文')).toMatchObject({ kinds: ['project', 'thread'], problems: [] })
    expect(parseAgentFile('/x/c.md', '---\nkind: codign\n---\n正文')).toMatchObject({ kinds: [], problems: ['kind 不认识:codign'] })
    expect(parseAgentFile('/x/t.md', '---\nthinking: HIGH\nskills: a, b\n---\n正文')).toMatchObject({ thinking: 'high', skills: ['a', 'b'], problems: [] })
    expect(parseAgentFile('/x/u.md', '---\nthinking: huge\n---\n正文')).toMatchObject({ thinking: null, problems: ['thinking 不认识:huge(只有 off、on、minimal、low、medium、high、xhigh、max)'] })
    expect(parseAgentFile('/x/d.md', '---\nkind: ,\n---\n正文')).toMatchObject({ kinds: ALL_KINDS, problems: [] })
    expect(parseAgentFile('/x/f.md', '---\nkind: Channel\ntools: projects\n---\n正文')).toMatchObject({ kinds: ['channel'], tools: ['projects'], problems: [] })
  })
})

describe('agent 扩展的项目两只内置:project 给主聊天、thread 给线程(装上 threads 扩展)', () => {
  let world: World
  beforeEach(async () => {
    world = await buildWorld({ extensions: [agentExtension, threadsExtension], http: true })
    await fs.mkdir(worldAgentsDir(), { recursive: true })
  })
  afterEach(async () => {
    await world.dispose()
  })
  const toolNames = (index: number): string[] => world.fake.requests[index].tools.map((t) => t.name)
  const worldAgentsDir = (): string => path.join(world.root, 'store', 'ext', 'agent', 'truth')
  const agentClient = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(agentContract)

  it('线程自己挑了工具也还带着 exit', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id, settings: { tools: ['read'] } })
    expect(thread.task().settings.tools).toEqual(['exit', 'read'])
    const alone = await world.sessions.create({ workdir: world.workdir, settings: { tools: ['read'] } })
    expect(alone.task().settings.tools).toEqual(['read'])
  })

  it('kind: thread 的用户定义只能激活到 thread 那一格(激活到 coding 是 AGENT_KIND_MISMATCH),激活后只换线程(带父的 coding 会话):不带父的 coding、project、chat 会话照旧内置那只', async () => {
    await fs.writeFile(path.join(worldAgentsDir(), 'worker.md'), '---\nname: worker\nkind: thread\ntools: read\n---\n你是只读的线程。\n')
    const agent = agentClient()
    await agent.commands.reload({})
    expect((await agent.queries.list({})).agents.find((a) => a.name === 'worker')).toMatchObject({ kinds: ['thread'], problems: [] })
    await expect(agent.commands.activate({ kind: 'coding', name: 'worker' })).rejects.toMatchObject({ code: 'AGENT_KIND_MISMATCH' })
    expect(await agent.commands.activate({ kind: 'thread', name: 'worker' })).toEqual({ active: { chat: null, coding: null, project: null, thread: 'worker', channel: null } })

    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    expect(thread.task().memory.system.map((s) => s.text)).toEqual(['你是只读的线程。'])
    expect(thread.task().settings.tools).toEqual(['exit', 'read'])
    expect((await world.sessions.create({ workdir: world.workdir })).task().memory.system.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    expect(project.task().memory.system.map((s) => s.text)).toEqual([PROJECT_INSTRUCTIONS])
    expect((await world.sessions.create({})).task().memory.system.map((s) => s.text)).toEqual([CHAT_INSTRUCTIONS])

    expect(await agent.commands.activate({ kind: 'thread', name: null })).toEqual({ active: { chat: null, coding: null, project: null, thread: null, channel: null } })
    expect(thread.task().memory.system.map((s) => s.text)).toEqual([THREAD_INSTRUCTIONS])
  })

  it('channel 一格:渠道会话(不论种类)选到内置 channel —— 聊天软件里的规矩、不提具体渠道、工具与项目相同(开线程、读、写 #名字);普通 chat 会话照旧内置 chat;kind: channel 的用户文件只能激活到 channel 那一格,激活后只换渠道会话', async () => {
    await fs.writeFile(path.join(worldAgentsDir(), 'relay.md'), '---\nname: relay\nkind: channel\ntools: project, read\n---\n转发的。\n')
    const agent = agentClient()
    await agent.commands.reload({})
    const im = await world.sessions.create({ channel: { id: 'im', peer: { kind: 'user', id: 'p1' } } })
    const plain = await world.sessions.create({})
    expect(im.task().memory.system.map((s) => s.text)).toEqual([CHANNEL_INSTRUCTIONS])
    expect(CHANNEL_INSTRUCTIONS).toContain('thread_open')
    expect(im.task().settings.tools).toEqual(PROJECT_REQUEST_TOOLS)
    expect(plain.task().memory.system.map((s) => s.text)).toEqual([CHAT_INSTRUCTIONS])
    expect(plain.task().settings.tools).toEqual(['read'])
    await expect(agent.commands.activate({ kind: 'chat', name: 'relay' })).rejects.toMatchObject({ code: 'AGENT_KIND_MISMATCH' })
    expect(await agent.commands.activate({ kind: 'channel', name: 'relay' })).toEqual({ active: { chat: null, coding: null, project: null, thread: null, channel: 'relay' } })
    expect(im.task().memory.system.map((s) => s.text)).toEqual(['转发的。'])
    expect(im.task().settings.tools).toEqual(['read', 'thread_open'])
    expect(plain.task().memory.system.map((s) => s.text)).toEqual([CHAT_INSTRUCTIONS])
    expect(plain.task().settings.tools).toEqual(['read'])
  })

  it('project 会话:system 以项目规矩开头,请求的工具是 project 集合加 read 与 write(只能写 #名字),不带 bash', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await project.send({ text: '你好' })
    await project.idle()
    expect(project.task().memory.system.map((s) => [s.id, s.text, s.order])).toEqual([['agent', PROJECT_INSTRUCTIONS, -100]])
    expect(world.fake.requests[0].system.startsWith(`${PROJECT_INSTRUCTIONS}\n\n<tool-usage>\n`)).toBe(true)
    expect(toolNames(0)).toEqual(PROJECT_REQUEST_TOOLS)
    expect(toolNames(0)).not.toContain('bash')
  })

  it('线程(带父的 coding 会话):system 以线程规矩开头,工具是 local 五只加 exit;exit 调得到,账本里记下 session/exited', async () => {
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id, title: '修登录' })
    await thread.send({ text: '!tool exit {"ok":true,"summary":"改好了。测试都过。"}' })
    await thread.idle()
    expect(thread.task().memory.system.map((s) => [s.id, s.text])).toEqual([['agent', THREAD_INSTRUCTIONS]])
    expect(world.fake.requests[0].system.startsWith(`${THREAD_INSTRUCTIONS}\n\n<tool-usage>\n`)).toBe(true)
    expect(toolNames(0)).toEqual(['bash', 'edit', 'exit', 'read', 'stop', 'write'])
    const records = await thread.records()
    expect(records.filter((r) => r.type === 'toolCall/result').map((r) => (r.data as { ok: boolean }).ok)).toEqual([true])
    expect(records.filter((r) => r.type === 'session/exited').map((r) => r.data)).toEqual([{ ok: true, summary: '改好了。测试都过。', by: 'agent' }])
  })

  it('不带父的 coding 会话照旧是内置 coding:编码规矩、工具是 local 五只', async () => {
    const coding = await world.sessions.create({ workdir: world.workdir })
    await coding.send({ text: '看看仓库' })
    await coding.idle()
    expect(coding.task().memory.system.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    expect(toolNames(0)).toEqual(['bash', 'edit', 'read', 'stop', 'thread_open', 'write'])
  })
})
