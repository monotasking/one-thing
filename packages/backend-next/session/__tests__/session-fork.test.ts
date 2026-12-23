import { afterEach, describe, expect, it } from 'vitest'
import { numberedTimeline } from '@onething/contract/session-branch'
import { foldAll, type FoldedSession } from '@onething/contract/session-fold'
import type { Session } from '../session-commands.js'
import { recordsBeforeCall } from '../session-fork.js'
import { buildWorld, turnWithSteering, type World } from './session-world.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const say = async (session: Session, text: string) => {
  const sent = await session.send({ text })
  await session.idle()
  return sent
}
const outline = (fold: FoldedSession): string[] => numberedTimeline(fold, 'main').map(({ number, entry, deleted }) => {
  if (deleted) return `${number} 删了`
  if (entry.kind === 'user') return `${number} 用户 ${String(entry.message.content)}`
  return `${number} 助手 ${entry.parts.map((part) => (part.kind === 'tool' ? `<${part.toolId}>` : `${part.kind}:${String(part.content)}`)).join(' ')}`
})

describe('建会话时的 fork:带着到某次工具调用之前的对话', () => {
  it('序号与原会话一致,那次调用与之后的不带;费用不重算,原会话一个字不动', async () => {
    const w = world = await buildWorld()
    const parent = await w.sessions.create({ id: 'P', workdir: w.workdir })
    await say(parent, '早先的话')
    w.fake.script([
      { parts: [{ kind: 'text', text: '先看看' }], toolCalls: [{ id: 'look', name: 'read', args: { path: 'a.txt' } }] },
      { parts: [{ kind: 'reasoning', text: '想一想' }, { kind: 'text', text: '开线程' }], toolCalls: [{ id: 'cut', name: 'read', args: { path: 'b.txt' } }, { id: 'beside', name: 'read', args: { path: 'c.txt' } }] },
      { parts: [{ kind: 'text', text: '开好了' }] },
    ])
    const turn = await say(parent, '干活')
    await say(parent, '后来的话')
    const before = JSON.stringify(await parent.records())

    const child = await w.sessions.create({ id: 'C', workdir: w.workdir, fork: { sessionId: 'P', runId: turn.runId, callId: 'cut' } })
    const cut = outline(parent.fold()).findIndex((line) => line.includes('开线程'))
    expect(outline(child.fold())).toEqual([...outline(parent.fold()).slice(0, cut), `${cut + 1} 助手 text:开线程`])
    const records = await child.records()
    expect(records.some((record) => record.type === 'request/response')).toBe(false)
    expect(JSON.stringify(await parent.records())).toBe(before)

    await say(child, '接着做')
    const sent = JSON.stringify(w.fake.requests.at(-1)!.messages)
    for (const text of ['干活', '先看看', '开线程', '接着做']) expect(sent).toContain(text)
    for (const text of ['后来的话', '开好了', '想一想', 'b.txt', 'c.txt']) expect(sent).not.toContain(text)
    expect(w.fake.requests.at(-1)!.messages.at(-1)!.role).toBe('user')

    const reopened = world = await w.reopen()
    expect(outline((await reopened.sessions.open('C')).fold()).slice(0, cut + 1)).toEqual(outline(child.fold()).slice(0, cut + 1))
  }, 20_000)

  it('那次请求还没读到的插话不带', async () => {
    const w = world = await buildWorld()
    const parent = await w.sessions.create({ id: 'P', workdir: w.workdir })
    const turn = await turnWithSteering(w, parent)
    const child = await w.sessions.create({ id: 'C', workdir: w.workdir, fork: { sessionId: 'P', runId: turn.runId, callId: 'steer-read' } })
    expect(outline(child.fold())).toEqual(['1 用户 开始', '2 助手 text:先做第一步'])
  }, 20_000)

  it('删掉的消息留占位、不带内容,后面的序号不变', async () => {
    const w = world = await buildWorld()
    const parent = await w.sessions.create({ id: 'P', workdir: w.workdir })
    const wrong = await say(parent, '说错的话')
    const turn = await turnWithSteering(w, parent)
    const records = await parent.records()
    const last = records.at(-1)!
    const deleted = [...records, { type: 'message/deleted' as const, data: { messageId: wrong.messageId }, seq: last.seq + 1, time: last.time }]
    const kept = recordsBeforeCall(deleted, { sessionId: 'P', runId: turn.runId, callId: 'steer-read' })
    const fold = foldAll('C', [records[0], ...kept])
    expect(outline(fold)).toEqual(['1 删了', '2 助手 text:echo(1): 说错的话', '3 用户 开始', '4 助手 text:先做第一步'])
    expect(JSON.stringify(kept.filter((record) => record.type === 'message/user'))).not.toContain('说错的话')
  }, 20_000)

  it('没有那次调用:建会话失败,不留下空会话', async () => {
    const w = world = await buildWorld()
    const parent = await w.sessions.create({ id: 'P', workdir: w.workdir })
    const turn = await say(parent, '你好')
    await expect(w.sessions.create({ id: 'C', workdir: w.workdir, fork: { sessionId: 'P', runId: turn.runId, callId: '没有' } })).rejects.toThrow(/没有这次调用/)
    expect(w.sessions.list({}).map((row) => row.meta.id)).toEqual(['P'])
  })
})
