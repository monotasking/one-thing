import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentContract } from '@onething/contract/agent'
import { Client, Transport } from '@onething/client-next/client-next'
import { createStderrLogger } from '@onething/backend-next/logging'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { BUILTIN_AGENTS, CHAT_INSTRUCTIONS, CODING_INSTRUCTIONS } from '../agent-builtin-definitions.js'
import { parseAgentFile, type AgentDefinition } from '../agent-definition.js'
import { agentExtension } from '../agent-extension.js'
import { selectAgent } from '../agent-selection.js'
import { migrateAgentSettings } from '../agent-settings.js'

let root: string
let backend: Backend
let client: Client
let fake: FakeProviderExports['provider']
let logLines: string[]
const agentsDir = () => path.join(root, 'store', 'ext', 'agent', 'truth')
const settingsFile = () => path.join(root, 'store', 'settings.json')
const warnings = (msg: string): Record<string, unknown>[] => logLines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.level === 'warn' && row.msg === msg)
async function assemble(): Promise<void> {
  logLines = []
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, agentExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, log: createStderrLogger('test', (line) => { logLines.push(line) }) })
  fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
  const address = backend.address()!
  client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
}
async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(condition()).toBe(true)
}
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

describe('agent 定义扩展', () => {
  it('两只内置缺省:coding 会话 system 以编码规矩开头、请求的工具是 local 集合 bash / read / write;chat 会话 system 就是聊天规矩、请求不带工具、没有 <tool-usage>', async () => {
    const coding = await backend.sessions.create({ workdir: root })
    expect(coding.environment().tools).toEqual(['bash', 'read', 'write'])
    expect(coding.environment().promptSystem.map((s) => [s.id, s.text, s.order])).toEqual([['agent', CODING_INSTRUCTIONS, -100]])
    await coding.send({ text: '看看仓库' })
    await coding.idle()
    expect(fake.requests[0].system.startsWith(`${CODING_INSTRUCTIONS}\n\n<tool-usage>\n[bash]\n`)).toBe(true)
    expect(fake.requests[0].tools.map((t) => t.name)).toEqual(['bash', 'read', 'write'])

    const chat = await backend.sessions.create({})
    expect(chat.environment().kind).toBe('chat')
    expect(chat.environment().tools).toEqual([])
    await chat.send({ text: '你好' })
    await chat.idle()
    expect(fake.requests[1].system).toBe(CHAT_INSTRUCTIONS)
    expect(fake.requests[1].system).not.toContain('<tool-usage>')
    expect(fake.requests[1].tools).toEqual([])
  })

  it('agent.list 先列两只内置(builtin 为真、file 为空、带模型拿到的指令原文)再列目录里的;两格 active 都是 null', async () => {
    expect(await client.of(agentContract).queries.list({})).toEqual({
      dir: agentsDir(),
      active: { chat: null, coding: null },
      agents: [
        { name: 'chat', builtin: true, file: null, kinds: ['chat'], providerId: null, modelId: null, tools: [], unknown: [], instructions: CHAT_INSTRUCTIONS, problems: [] },
        { name: 'coding', builtin: true, file: null, kinds: ['coding'], providerId: null, modelId: null, tools: ['local'], unknown: [], instructions: CODING_INSTRUCTIONS, problems: [] },
        { name: 'coder', builtin: false, file: path.join(agentsDir(), 'coder.md'), kinds: ['chat', 'coding'], providerId: 'fake', modelId: 'fake-counted', tools: ['read', 'write'], unknown: [], instructions: '你是写代码的助手,只改要改的那几行。', problems: [] },
      ],
    })
  })

  it('激活到 coding 那一格的 agent 决定模型、system 开头一段与工具面;会话账本里定了模型的优先;那一格传 null 回到内置 coding;新文件靠 reload,改文件自动重读', async () => {
    const agent = client.of(agentContract)
    await expect(agent.commands.activate({ kind: 'coding', name: 'nope' })).rejects.toMatchObject({ code: 'AGENT_NOT_FOUND' })
    expect(await agent.commands.activate({ kind: 'coding', name: 'coder' })).toEqual({ active: { chat: null, coding: 'coder' } })

    const session = await backend.sessions.create({ workdir: root })
    const environment = session.environment()
    expect([environment.providerId, environment.modelId]).toEqual(['fake', 'fake-counted'])
    expect(environment.tools).toEqual(['read', 'write'])
    expect(environment.promptSystem.map((s) => [s.id, s.text])).toEqual([['agent', '你是写代码的助手,只改要改的那几行。']])
    await session.send({ text: '你好' })
    await session.idle()
    expect(fake.requests[0]?.system.startsWith('你是写代码的助手')).toBe(true)
    expect(fake.requests[0]?.tools.map((t) => t.name)).toEqual(['read', 'write'])
    expect(fake.requests[0]?.modelId).toBe('fake-counted')
    expect((await backend.sessions.create({})).environment().promptSystem.map((s) => s.text)).toEqual([CHAT_INSTRUCTIONS])

    const pinned = await backend.sessions.create({ workdir: root, modelId: 'fake-1' })
    expect(pinned.environment().modelId).toBe('fake-1')
    expect(pinned.environment().promptSystem).toHaveLength(1)

    expect(await agent.commands.activate({ kind: 'coding', name: null })).toEqual({ active: { chat: null, coding: null } })
    const plain = await backend.sessions.create({ workdir: root })
    expect(plain.environment().modelId).toBe('fake-1')
    expect(plain.environment().tools).toEqual(['bash', 'read', 'write'])
    expect(plain.environment().promptSystem.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])

    const fileCards = async () => (await agent.queries.list({})).agents.filter((a) => !a.builtin)
    await fs.writeFile(path.join(agentsDir(), 'writer.md'), '---\nmodel: fake-1\n---\n你是写作助手。\n')
    expect((await fileCards()).map((a) => a.name)).toEqual(['coder'])
    expect((await agent.commands.reload({})).agents.filter((a) => !a.builtin).map((a) => [a.name, a.providerId, a.modelId, a.tools])).toEqual([['coder', 'fake', 'fake-counted', ['read', 'write']], ['writer', null, 'fake-1', null]])

    await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nmodel: fake-counted\n---\n改过的指令。\n')
    for (let i = 0; i < 100; i++) {
      if ((await fileCards()).find((a) => a.name === 'coder')?.instructions === '改过的指令。') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect((await fileCards()).find((a) => a.name === 'coder')).toMatchObject({ providerId: null, tools: null, instructions: '改过的指令。' })
  })

  it('tools 一行是挑选:集合名与工具 id 混写,展开去重按 id 排;挑了登记表里没有的不进面、卡片的 unknown 列出来;不写 kind 的两格都能激活,工具面不看会话种类', async () => {
    await fs.writeFile(path.join(agentsDir(), 'picker.md'), '---\nname: picker\ntools: write, local, ghost\n---\n挑工具的助手。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    expect((await agent.queries.list({})).agents.find((a) => a.name === 'picker')).toMatchObject({ kinds: ['chat', 'coding'], tools: ['write', 'local', 'ghost'], unknown: ['ghost'] })
    expect(await agent.commands.activate({ kind: 'coding', name: 'picker' })).toEqual({ active: { chat: null, coding: 'picker' } })
    expect(await agent.commands.activate({ kind: 'chat', name: 'picker' })).toEqual({ active: { chat: 'picker', coding: 'picker' } })

    const coding = await backend.sessions.create({ workdir: root })
    expect(coding.environment().tools).toEqual(['bash', 'read', 'write'])
    await coding.send({ text: '你好' })
    await coding.idle()
    expect(fake.requests[0].tools.map((t) => t.name)).toEqual(['bash', 'read', 'write'])
    expect((await backend.sessions.create({})).environment().tools).toEqual(['bash', 'read', 'write'])
    expect(warnings('agent picks tools that are not registered').at(-1)).toMatchObject({ agent: 'picker', unknown: ['ghost'] })
  })

  it('kind: chat 的 agent 激活到 coding 那一格:AGENT_KIND_MISMATCH,设置不动;激活到 chat 那一格照常,只换 chat 会话', async () => {
    await fs.writeFile(path.join(agentsDir(), 'talker.md'), '---\nname: talker\nkind: chat\n---\n你是陪聊的。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    expect((await agent.queries.list({})).agents.find((a) => a.name === 'talker')).toMatchObject({ kinds: ['chat'], tools: null, unknown: [], problems: [] })
    await expect(agent.commands.activate({ kind: 'coding', name: 'talker' })).rejects.toMatchObject({ code: 'AGENT_KIND_MISMATCH' })
    expect((await agent.queries.list({})).active).toEqual({ chat: null, coding: null })
    expect(await agent.commands.activate({ kind: 'chat', name: 'talker' })).toEqual({ active: { chat: 'talker', coding: null } })

    expect((await backend.sessions.create({})).environment().promptSystem.map((s) => s.text)).toEqual(['你是陪聊的。'])
    expect((await backend.sessions.create({ workdir: root })).environment().promptSystem.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
  })

  it('用户定义不写 tools 沿用这种会话内置那只的挑选:kind: chat 的激活到 chat 那一格,请求不带 tools;不写 kind 也不写 tools 的激活到 coding 那一格,请求的工具是 local', async () => {
    await fs.writeFile(path.join(agentsDir(), 'talker.md'), '---\nname: talker\nkind: chat\n---\n你是陪聊的。\n')
    await fs.writeFile(path.join(agentsDir(), 'bare.md'), '只有正文的编码助手。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    await agent.commands.activate({ kind: 'chat', name: 'talker' })
    await agent.commands.activate({ kind: 'coding', name: 'bare' })

    const chat = await backend.sessions.create({})
    expect(chat.environment().tools).toEqual([])
    await chat.send({ text: '你好' })
    await chat.idle()
    expect(fake.requests[0].system).toBe('你是陪聊的。')
    expect(fake.requests[0].tools).toEqual([])

    const coding = await backend.sessions.create({ workdir: root })
    await coding.send({ text: '看看仓库' })
    await coding.idle()
    expect(fake.requests[1].system.startsWith('只有正文的编码助手。\n\n<tool-usage>\n')).toBe(true)
    expect(fake.requests[1].tools.map((t) => t.name)).toEqual(['bash', 'read', 'write'])
  })

  it('定义有问题(kind 里有不认识的词):卡片的 problems 列出来,哪一格都激活不了(AGENT_INVALID,消息就是那几条问题),设置不动', async () => {
    await fs.writeFile(path.join(agentsDir(), 'typo.md'), '---\nname: typo\nkind: codign\n---\n拼错了。\n')
    await fs.writeFile(path.join(agentsDir(), 'later.md'), '---\nname: later\nkind: chat, project\n---\n以后的种类。\n')
    const agent = client.of(agentContract)
    await agent.commands.reload({})
    const cards = (await agent.queries.list({})).agents
    expect(cards.find((a) => a.name === 'typo')).toMatchObject({ kinds: [], problems: ['kind 不认识:codign'] })
    expect(cards.find((a) => a.name === 'later')).toMatchObject({ kinds: ['chat'], problems: ['kind 不认识:project'] })
    await expect(agent.commands.activate({ kind: 'coding', name: 'typo' })).rejects.toMatchObject({ code: 'AGENT_INVALID', message: expect.stringContaining('kind 不认识:codign') })
    await expect(agent.commands.activate({ kind: 'chat', name: 'later' })).rejects.toMatchObject({ code: 'AGENT_INVALID', message: expect.stringContaining('kind 不认识:project') })
    expect((await agent.queries.list({})).active).toEqual({ chat: null, coding: null })
  })

  it('激活的那只后来 kind 不再含这一格、有了问题、文件没了:回退内置那只,每次环境重算记一行 warn 写明哪只与原因', async () => {
    const agent = client.of(agentContract)
    await agent.commands.activate({ kind: 'coding', name: 'coder' })
    expect((await backend.sessions.create({ workdir: root })).environment().tools).toEqual(['read', 'write'])
    const fellBack = 'active agent is not usable, using the builtin one'
    expect(warnings(fellBack)).toEqual([])

    await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nkind: chat\ntools: read, write\n---\n你是写代码的助手。\n')
    await agent.commands.reload({})
    const mismatched = await backend.sessions.create({ workdir: root })
    expect(mismatched.environment().promptSystem.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    expect(mismatched.environment().tools).toEqual(['bash', 'read', 'write'])
    expect(warnings(fellBack).at(-1)).toMatchObject({ kind: 'coding', agent: 'coder', reason: 'kind-mismatch' })

    await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nkind: coding, codign\n---\n你是写代码的助手。\n')
    await agent.commands.reload({})
    expect((await backend.sessions.create({ workdir: root })).environment().promptSystem.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    expect(warnings(fellBack).at(-1)).toMatchObject({ kind: 'coding', agent: 'coder', reason: 'invalid' })

    await fs.rm(path.join(agentsDir(), 'coder.md'))
    await agent.commands.reload({})
    expect((await backend.sessions.create({ workdir: root })).environment().promptSystem.map((s) => s.text)).toEqual([CODING_INSTRUCTIONS])
    expect(warnings(fellBack).at(-1)).toMatchObject({ kind: 'coding', agent: 'coder', reason: 'missing' })
    expect((await agent.queries.list({})).active).toEqual({ chat: null, coding: 'coder' })
  })

  it('换 coding 那一格的 agent:正在跑的一轮工具面与 system 不变,下一轮才换', async () => {
    fake.script([
      { toolCalls: [{ id: 'w1', name: 'write', args: { path: 'out.txt', content: 'x' } }] },
      { parts: [{ kind: 'text', text: '写好了' }] },
      { parts: [{ kind: 'text', text: '好' }] },
    ])
    const agent = client.of(agentContract)
    const session = await backend.sessions.create({ workdir: root })
    await session.send({ text: '写个文件' })
    await waitFor(() => session.pendingPermissions().length === 1)
    await agent.commands.activate({ kind: 'coding', name: 'coder' })
    expect(session.environment().tools).toEqual(['read', 'write'])
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(fake.requests.map((r) => r.tools.map((t) => t.name))).toEqual([['bash', 'read', 'write'], ['bash', 'read', 'write']])
    expect(fake.requests.every((r) => r.system.startsWith(CODING_INSTRUCTIONS))).toBe(true)

    await session.send({ text: '再说一句' })
    await session.idle()
    expect(fake.requests[2].tools.map((t) => t.name)).toEqual(['read', 'write'])
    expect(fake.requests[2].system.startsWith('你是写代码的助手')).toBe(true)
  })

  it('设置迁移:版本 1 的 active 一个名字读出来是两格相同的名字、文件改写成版本 2;null 迁成两格 null', async () => {
    await backend.dispose()
    await fs.writeFile(settingsFile(), JSON.stringify({ agent: { version: 1, value: { active: 'coder' } } }))
    await assemble()
    expect(backend.settings.get('agent')).toEqual({ active: { chat: 'coder', coding: 'coder' } })
    expect((await client.of(agentContract).queries.list({})).active).toEqual({ chat: 'coder', coding: 'coder' })
    expect((await backend.sessions.create({})).environment().tools).toEqual(['read', 'write'])
    for (let i = 0; i < 100 && JSON.parse(await fs.readFile(settingsFile(), 'utf8')).agent.version !== 2; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(JSON.parse(await fs.readFile(settingsFile(), 'utf8')).agent).toEqual({ version: 2, value: { active: { chat: 'coder', coding: 'coder' } } })
    expect(migrateAgentSettings({ active: null }, 1)).toEqual({ active: { chat: null, coding: null } })
  })

  it('selectAgent:那一格有名字、定义在、没问题、kind 含这一格才用它,不写 tools 沿用内置那只的挑选;否则用内置那只并说明回退原因', () => {
    const mine: AgentDefinition = { name: 'mine', file: '/x/mine.md', kinds: ['coding'], providerId: null, modelId: null, tools: null, instructions: '我的', problems: [] }
    const broken: AgentDefinition = { ...mine, name: 'broken', problems: ['kind 不认识:x'] }
    const files = new Map([['mine', mine], ['broken', broken]])
    const pick = (kind: 'chat' | 'coding', name: string | null) => selectAgent({ kind, active: { chat: null, coding: null, [kind]: name }, files, builtins: BUILTIN_AGENTS })
    expect(pick('coding', 'mine')).toEqual({ definition: mine, tools: ['local'], fallback: null })
    expect(pick('coding', null)).toEqual({ definition: BUILTIN_AGENTS.coding, tools: ['local'], fallback: null })
    expect(pick('chat', 'mine')).toEqual({ definition: BUILTIN_AGENTS.chat, tools: [], fallback: { name: 'mine', reason: 'kind-mismatch' } })
    expect(pick('coding', 'broken')).toEqual({ definition: BUILTIN_AGENTS.coding, tools: ['local'], fallback: { name: 'broken', reason: 'invalid' } })
    expect(pick('coding', 'gone')).toEqual({ definition: BUILTIN_AGENTS.coding, tools: ['local'], fallback: { name: 'gone', reason: 'missing' } })
  })

  it('parseAgentFile:没有 frontmatter 时名字取文件名、全文是指令、两种会话都能用;字段缺省为空;tools 与 kind 逗号分开,kind 里不认识的词进 problems', () => {
    expect(parseAgentFile('/x/plain.md', '只有正文')).toEqual({ name: 'plain', file: '/x/plain.md', kinds: ['chat', 'coding'], providerId: null, modelId: null, tools: null, instructions: '只有正文', problems: [] })
    expect(parseAgentFile('/x/a.md', '---\nname: 助手\nkind: Coding\ntools: read , bash,\n---\n\n正文\n')).toMatchObject({ name: '助手', kinds: ['coding'], tools: ['read', 'bash'], instructions: '正文', problems: [] })
    expect(parseAgentFile('/x/b.md', '---\nkind: coding, chat, project\n---\n正文')).toMatchObject({ kinds: ['chat', 'coding'], problems: ['kind 不认识:project'] })
    expect(parseAgentFile('/x/c.md', '---\nkind: codign\n---\n正文')).toMatchObject({ kinds: [], problems: ['kind 不认识:codign'] })
    expect(parseAgentFile('/x/d.md', '---\nkind: ,\n---\n正文')).toMatchObject({ kinds: ['chat', 'coding'], problems: [] })
  })
})
