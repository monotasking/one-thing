import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionCard } from '@onething/contract/session'
import type { FoldedAssistantMessage, FoldedMessage, FoldedNotice, FoldedUserMessage } from '@onething/contract/session-fold'
import type { MessageUser, SealedSessionRecord } from '@onething/contract/session-records'
import { finalTextOf } from '@onething/contract/session-turns'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { agentExtension } from '../../agent/agent-extension.js'
import { threadsExtension } from '../threads-extension.js'
import { forwardedWords, projectOf, runUserMessages } from '../threads-project-send.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

async function waitFor(condition: () => boolean | Promise<boolean>, attempts = 1000): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

const channel = { id: 'im', peer: { kind: 'user' as const, id: 'wx-1' } }
const ONE_PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const sendCall = (args: Record<string, unknown>): string => `!tool project_send ${JSON.stringify(args)}`
const userRecords = (records: readonly SealedSessionRecord[]): MessageUser['data'][] => records.flatMap((record) => (record.type === 'message/user' ? [record.data] : []))
const toolResults = (records: readonly SealedSessionRecord[]) => records.flatMap((record) => (record.type === 'toolCall/result' ? [{ ok: record.data.ok, text: 'text' in record.data.result ? record.data.result.text : null }] : []))
const notices = async (w: World, id: string): Promise<readonly FoldedNotice[]> => (await w.sessions.open(id)).fold().notices

const card = (patch: Partial<SessionCard> & Pick<SessionCard, 'id'>): SessionCard => ({
  kind: 'project', spaceId: 'default', title: null, workdir: '/w', parentSessionId: null, ordinal: null, channel: null, providerId: null, modelId: null,
  pinned: false, archived: false, deleted: false, createdAt: 1, updatedAt: 1, lastSeq: 1, ...patch,
})

const user = (id: string, seq: number, patch: Partial<FoldedUserMessage> = {}): FoldedUserMessage => ({
  role: 'user', id, seq, time: seq, branchId: 'main', content: id, attachments: [], source: 'user', origin: { sessionId: 's', messageId: id }, deleted: false, ...patch,
})

const assistant = (id: string, seq: number, userMessageId: string, branchId = 'main'): FoldedMessage => ({
  role: 'assistant', id, seq, time: seq, branchId, userMessageId, origin: { sessionId: 's', messageId: userMessageId }, providerId: 'fake', modelId: 'fake-1',
  environmentBlocks: [], status: 'streaming', parts: [], usage: null, requests: 0, readThrough: [], error: null, rejectedReason: null, deleted: false,
})

describe('project_send:把这一轮用户的原话转进项目主聊天', () => {
  it('渠道会话里调 project_send:原话(带附件)原样进那个项目的主聊天、补充空一行接在后面;那条消息的来源是渠道会话里那句话;工具答已转给谁;项目跑完的最终回复作为 reply 通知回到渠道会话', async () => {
    const w = world = await buildWorld({ extensions: [agentExtension, threadsExtension] })
    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '新后端', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '旁的项目' })
    const im = await w.sessions.create({ channel, title: '聊天软件', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    const shot = path.join(w.root, 'shot.png')
    await fs.writeFile(shot, Buffer.from(ONE_PIXEL_PNG, 'base64'))
    const said = sendCall({ project: '新后端', note: '顺便看看日志' })
    const { messageId } = await im.send({ text: said, attachments: [{ path: shot }] })
    expect((await im.idle())?.outcome).toBe('completed')
    expect(toolResults(await im.records())).toEqual([{ ok: true, text: '已转给 新后端,它的回复会自动发回这里' }])
    await waitFor(() => project.fold().messages.some((m) => m.role === 'assistant' && m.status === 'completed'))
    const [forwarded] = userRecords(await project.records())
    expect(forwarded).toMatchObject({ content: `${said}\n\n补充:顺便看看日志`, source: 'ext:threads', origin: { sessionId: im.id, messageId } })
    expect(forwarded.attachments.map((attachment) => [attachment.path, attachment.mime])).toEqual([[shot, 'image/png']])
    await waitFor(async () => (await notices(w, im.id)).length > 0)
    const reply = project.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')!
    expect(finalTextOf(reply)).toContain('补充:顺便看看日志')
    expect(await notices(w, im.id)).toEqual([expect.objectContaining({ kind: 'reply', from: expect.objectContaining({ sessionId: project.id, runId: reply.id, title: '新后端' }), text: finalTextOf(reply) })])
  }, 20_000)

  it('project 按会话 id、标题全等、再大小写不敏感全等匹配;对不上、对上好几个、对上的不是项目(或已归档)都答工具错误并列出候选;不转任何话', async () => {
    const w = world = await buildWorld({ extensions: [agentExtension, threadsExtension] })
    const alpha = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: 'Alpha' })
    await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '同名' })
    await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '同名' })
    const shelved = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '旧项目' })
    await shelved.appendMeta({ type: 'session/archived', data: { archived: true } })
    const chat = await w.sessions.create({ title: '闲聊' })
    const tries = [{ project: 'alpha' }, { project: alpha.id }, { project: '同名' }, { project: '没有这个' }, { project: chat.id }, { project: '旧项目' }]
    const results: Array<{ ok: boolean; text: unknown }> = []
    for (const [index, args] of tries.entries()) {
      const im = await w.sessions.create({ channel: { id: 'im', peer: { kind: 'user', id: `wx-${index}` } } })
      await im.send({ text: sendCall(args) })
      await im.idle()
      await alpha.idle()
      results.push(...toolResults(await im.records()))
    }
    expect(results.slice(0, 2)).toEqual([{ ok: true, text: '已转给 Alpha,它的回复会自动发回这里' }, { ok: true, text: '已转给 Alpha,它的回复会自动发回这里' }])
    expect(results.slice(2).map((r) => r.ok)).toEqual([false, false, false, false])
    expect(results[2].text).toMatch(/有 2 个项目都对得上 同名:同名\(.+\)、同名\(.+\);project 改写会话 id/)
    expect(results[3].text).toMatch(/没有叫 没有这个 的项目;现有的项目:.*Alpha\(/)
    expect(results[3].text).not.toContain('旧项目')
    expect(results[4].text).toContain(`会话 ${chat.id} 是 chat 会话,不是能转的项目`)
    expect(results[5].text).toMatch(/没有叫 旧项目 的项目/)
    await alpha.idle()
    expect(userRecords(await alpha.records())).toHaveLength(2)
    expect(userRecords(await shelved.records())).toEqual([])
  }, 20_000)

  it('不转给自己:工具面上有 project_send 的项目会话(这里没装 agent 扩展,缺省面是全部常驻工具)写自己的标题,答没有这个项目,自己的账本里不多一条用户消息', async () => {
    const w = world = await buildWorld({ extensions: [threadsExtension] })
    const self = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '自己' })
    expect(self.task().settings.tools).toContain('project_send')
    await self.send({ text: sendCall({ project: '自己' }) })
    await self.idle()
    expect(toolResults(await self.records())).toEqual([{ ok: false, text: '工具执行失败:没有叫 自己 的项目;现有的项目:(还没有)' }])
    expect(userRecords(await self.records())).toHaveLength(1)
  })

  it('projectOf 纯函数:id 全等优先于大小写不敏感;标题大小写不敏感;没删没归档的 project 才算', () => {
    const cards = [card({ id: 'p1', title: 'Alpha' }), card({ id: 'P2', title: 'beta' }), card({ id: 'p3', title: 'gone', archived: true }), card({ id: 'c1', kind: 'chat', title: 'Alpha' })]
    expect(projectOf(cards, 'p1').id).toBe('p1')
    expect(projectOf(cards, ' ALPHA ').id).toBe('p1')
    expect(projectOf(cards, 'p2').id).toBe('P2')
    expect(() => projectOf(cards, 'gone')).toThrow('没有叫 gone 的项目;现有的项目:Alpha(p1)、beta(P2)')
    expect(() => projectOf(cards, 'p3')).toThrow('会话 p3 是已归档的 project 会话,不是能转的项目')
    expect(() => projectOf([], 'x')).toThrow('现有的项目:(还没有)')
  })

  it('这一轮的用户消息:触发它的那条、排队并进这一轮的(queuedFor)、轮开始后插话进来的,按顺序;别的轮、别的分支、删了的不算;多条原话空一行连起来、附件全带上', () => {
    const messages: FoldedMessage[] = [
      user('earlier', 1),
      assistant('r0', 2, 'earlier'),
      user('q1', 3, { queuedFor: 'r1' }),
      user('other-queue', 4, { queuedFor: 'r9' }),
      user('q2', 5, { queuedFor: 'r1', attachments: [{ path: '/a.png', name: 'a.png', mime: 'image/png', bytes: 1, sha256: 'x' }] }),
      assistant('r1', 6, 'q1'),
      user('steered', 7),
      user('gone', 8, { deleted: true }),
      user('side', 9, { branchId: 'b2' }),
      assistant('r2', 10, 'later'),
      user('later', 11),
    ]
    expect(runUserMessages(messages, 'r1').map((m) => m.id)).toEqual(['q1', 'q2', 'steered'])
    expect(runUserMessages(messages, 'r0').map((m) => m.id)).toEqual(['earlier'])
    expect(runUserMessages(messages, 'nope')).toEqual([])
    const words = forwardedWords(runUserMessages(messages, 'r1'), null)
    expect(words).toEqual({ text: 'q1\n\nq2\n\nsteered', attachments: [{ path: '/a.png' }] })
    expect(forwardedWords([user('only', 1, { content: '' })], '看看')).toEqual({ text: '补充:看看', attachments: [] })
    expect(() => forwardedWords([user('big', 1, { content: { ref: { hash: 'h', bytes: 70_000 } } })], null)).toThrow(/超过 64KB/)
    expect(() => forwardedWords([], null)).toThrow('找不到这一轮用户说的话')
  })
})
