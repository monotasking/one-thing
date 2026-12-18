import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ModelMessage } from '@onething/contract/stages'
import { agentExtension } from '../../extensions/agent/agent-extension.js'
import { buildWorld, type World } from './session-world.js'

let world: World | null = null
afterEach(async () => { await world?.dispose(); world = null })

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const SEES_ATTACHMENTS = { settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } } as const
const NOTES = '# 笔记\n第一行正文\n'

const referenceLine = (relative: string, mime: string): string => `<attachment path="${relative}" mime="${mime}" />\n`
const textBody = (name: string, mime: string, content: string): string => `<attachment name="${name}" mime="${mime}">\n${content}\n</attachment>\n`

async function writeFile(file: string, content: Buffer | string): Promise<string> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content)
  return file
}

function sentMessage(w: World, request: number, messageId: string): ModelMessage | undefined {
  return w.fake.requests[request]?.messages.find((message) => message.id === messageId)
}

async function outcomes(session: { records(): Promise<readonly { type: string; data: unknown }[]> }): Promise<unknown[]> {
  return (await session.records()).filter((record) => record.type === 'run/end').map((record) => (record.data as { outcome: string }).outcome)
}

describe('附件:引用路(有工作目录、常驻面上有 read、路径在工作目录之内、是文本)只给一行路径', () => {
  it('coding 会话:工作目录内的 .md 只有一行引用(路径相对工作目录、/ 分隔、属性转义)、请求里没有正文;同名前缀的兄弟目录里的 .md 内联正文;工作目录内的 png 照旧内联字节段', async () => {
    world = await buildWorld()
    const notes = await writeFile(path.join(world.workdir, 'notes.md'), NOTES)
    const nested = await writeFile(path.join(world.workdir, 'docs', 'R&D.md'), '研发\n')
    const sibling = await writeFile(path.join(`${world.workdir}-other`, 'far.md'), '外面的\n')
    const png = await writeFile(path.join(world.workdir, 'shot.png'), PNG)
    const session = await world.sessions.create({ ...SEES_ATTACHMENTS, workdir: world.workdir })
    expect(session.task().identity.kind).toBe('coding')
    expect(session.task().settings.tools).toContain('read')

    const { messageId } = await session.send({ text: '看附件', attachments: [{ path: notes }, { path: nested }, { path: sibling }, { path: png }] })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(sentMessage(world, 0, messageId)?.content).toEqual([
      { kind: 'text', text: referenceLine('notes.md', 'text/markdown') },
      { kind: 'text', text: referenceLine('docs/R&amp;D.md', 'text/markdown') },
      { kind: 'text', text: textBody('far.md', 'text/markdown', '外面的\n') },
      { kind: 'image', mime: 'image/png', name: 'shot.png', data: PNG.toString('base64') },
      { kind: 'text', text: '看附件' },
    ])
    const sent = JSON.stringify(world.fake.requests[0].messages)
    expect(sent).not.toContain('第一行正文')
    expect(sent).not.toContain('研发')
  })

  it('chat 会话(没有工作目录):同一个 .md 内联正文', async () => {
    world = await buildWorld()
    const notes = await writeFile(path.join(world.workdir, 'notes.md'), NOTES)
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    expect(session.task().identity.kind).toBe('chat')
    const { messageId } = await session.send({ text: '看', attachments: [{ path: notes }] })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(sentMessage(world, 0, messageId)?.content).toEqual([
      { kind: 'text', text: textBody('notes.md', 'text/markdown', NOTES) },
      { kind: 'text', text: '看' },
    ])
  })

  it('agent 把 coding 会话的面裁成没有 read:工作目录内的 .md 内联正文', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-reference-'))
    await writeFile(path.join(root, 'store', 'ext', 'agent', 'truth', 'noread.md'), '---\nname: noread\nkind: coding\ntools: write\n---\n只写不读的助手。\n')
    world = await buildWorld({ root, extensions: [agentExtension] })
    await world.settings.patch('agent', { active: { chat: null, coding: 'noread' } }, 'default')
    const notes = await writeFile(path.join(world.workdir, 'notes.md'), NOTES)
    const session = await world.sessions.create({ ...SEES_ATTACHMENTS, workdir: world.workdir })
    expect(session.task().identity.kind).toBe('coding')
    expect(session.task().settings.tools).toEqual(['write'])
    const { messageId } = await session.send({ text: '看', attachments: [{ path: notes }] })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(sentMessage(world, 0, messageId)?.content).toEqual([
      { kind: 'text', text: textBody('notes.md', 'text/markdown', NOTES) },
      { kind: 'text', text: '看' },
    ])
  })

  it('引用之后文件改了,模型按那个相对路径调 read 读到的是当下版本;引用行不变、不比 sha、没有「已改过」行', async () => {
    world = await buildWorld()
    const notes = await writeFile(path.join(world.workdir, 'notes.md'), '第一版\n')
    const session = await world.sessions.create({ ...SEES_ATTACHMENTS, workdir: world.workdir })
    const { messageId } = await session.send({ text: '先看看', attachments: [{ path: notes }] })
    expect((await session.idle())?.outcome).toBe('completed')

    await fs.writeFile(notes, '第二版\n')
    await session.send({ text: '!tool read {"path":"notes.md"}' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(world.fake.requests).toHaveLength(3)
    for (const request of [1, 2]) expect(sentMessage(world, request, messageId)).toEqual(sentMessage(world, 0, messageId))
    expect(sentMessage(world, 0, messageId)?.content[0]).toEqual({ kind: 'text', text: referenceLine('notes.md', 'text/markdown') })

    const toolResult = world.fake.requests[2].messages.flatMap((message) => message.content).find((part) => part.kind === 'tool_result')
    expect(toolResult?.kind === 'tool_result' ? String(toolResult.content) : null).toBe('1\t第二版\n[第 1–1 行,到文件末尾]')
    const sent = JSON.stringify(world.fake.requests)
    expect(sent).not.toContain('第一版')
    expect(sent).not.toContain('被改过')
  })

  it('引用路的文件被删了:下一轮请求里那一行照旧,没有「已不存在」行,两轮都 completed', async () => {
    world = await buildWorld()
    const notes = await writeFile(path.join(world.workdir, 'notes.md'), NOTES)
    const session = await world.sessions.create({ ...SEES_ATTACHMENTS, workdir: world.workdir })
    const { messageId } = await session.send({ text: '看', attachments: [{ path: notes }] })
    await session.idle()
    await fs.rm(notes)
    await session.send({ text: '再看' })
    await session.idle()
    expect(sentMessage(world, 1, messageId)?.content).toEqual([
      { kind: 'text', text: referenceLine('notes.md', 'text/markdown') },
      { kind: 'text', text: '看' },
    ])
    expect(JSON.stringify(world.fake.requests)).not.toContain('已不存在')
    expect(await outcomes(session)).toEqual(['completed', 'completed'])
  })
})
