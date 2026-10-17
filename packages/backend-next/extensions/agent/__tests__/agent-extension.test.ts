import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentContract } from '@onething/contract/agent'
import { Client, Transport } from '@onething/client-next/client-next'
import { assembleBackend, type Backend } from '../../../backend.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { parseAgentFile } from '../agent-definition.js'
import { agentExtension } from '../agent-extension.js'

let root: string
let backend: Backend
let client: Client
let fake: FakeProviderExports['provider']
const agentsDir = () => path.join(root, 'store', 'ext', 'agent', 'truth')
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-agent-'))
  await fs.mkdir(agentsDir(), { recursive: true })
  await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nprovider: fake\nmodel: fake-counted\ntools: read, write\n---\n你是写代码的助手,只改要改的那几行。\n')
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, agentExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
  const address = backend.address()!
  client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('agent 定义扩展', () => {
  it('激活的 agent 决定模型、system 开头一段与工具面;会话账本里定了模型的优先;取消激活回到缺省;新文件靠 reload,改文件自动重读', async () => {
    const agent = client.of(agentContract)
    expect(await agent.queries.list({})).toEqual({ dir: agentsDir(), active: null, agents: [{ name: 'coder', file: path.join(agentsDir(), 'coder.md'), providerId: 'fake', modelId: 'fake-counted', tools: ['read', 'write'], instructionChars: 18 }] })
    await expect(agent.commands.activate({ name: 'nope' })).rejects.toMatchObject({ code: 'AGENT_NOT_FOUND' })
    expect(await agent.commands.activate({ name: 'coder' })).toEqual({ active: 'coder' })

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

    const pinned = await backend.sessions.create({ workdir: root, modelId: 'fake-1' })
    expect(pinned.environment().modelId).toBe('fake-1')
    expect(pinned.environment().promptSystem).toHaveLength(1)

    expect(await agent.commands.activate({ name: null })).toEqual({ active: null })
    const plain = await backend.sessions.create({ workdir: root })
    expect(plain.environment().modelId).toBe('fake-1')
    expect(plain.environment().tools).toEqual(['bash', 'read', 'write'])
    expect(plain.environment().promptSystem).toEqual([])

    await fs.writeFile(path.join(agentsDir(), 'writer.md'), '---\nmodel: fake-1\n---\n你是写作助手。\n')
    expect((await agent.queries.list({})).agents.map((a) => a.name)).toEqual(['coder'])
    expect((await agent.commands.reload({})).agents.map((a) => [a.name, a.providerId, a.modelId, a.tools])).toEqual([['coder', 'fake', 'fake-counted', ['read', 'write']], ['writer', null, 'fake-1', null]])

    await fs.writeFile(path.join(agentsDir(), 'coder.md'), '---\nname: coder\nmodel: fake-counted\n---\n改过的指令。\n')
    for (let i = 0; i < 100; i++) {
      if ((await agent.queries.list({})).agents.find((a) => a.name === 'coder')?.instructionChars === 6) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect((await agent.queries.list({})).agents.find((a) => a.name === 'coder')).toMatchObject({ providerId: null, tools: null, instructionChars: 6 })
  })

  it('parseAgentFile:没有 frontmatter 时名字取文件名、全文是指令;字段缺省为空;tools 逗号分开', () => {
    expect(parseAgentFile('/x/plain.md', '只有正文')).toEqual({ name: 'plain', file: '/x/plain.md', providerId: null, modelId: null, tools: null, instructions: '只有正文' })
    expect(parseAgentFile('/x/a.md', '---\nname: 助手\ntools: read , bash,\n---\n\n正文\n')).toMatchObject({ name: '助手', tools: ['read', 'bash'], instructions: '正文' })
  })
})
