import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fold, foldAll, type FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { describe, expect, it } from 'vitest'
import { foldedView, projectFoldedMessage, type LivePart } from './folded-view'

/**
 * `folded-view` 吃契约的 `ledger-v1` 金样(S4-b 笔 2):形对、身份稳。
 *
 * 金样是契约包自己的 `__fixtures__/ledger-v1/*.jsonl`(后端与契约的测试吃同一份),这里用契约的 `foldAll`
 * 折出来再摆 —— 不手抄一份「后端下发的折账」(那才是会漂的第二产地)。
 */

const FIXTURES = path.resolve(__dirname, '../../../../../packages/contract/__fixtures__/ledger-v1')

function records(name: string): SealedSessionRecord[] {
  return readFileSync(path.join(FIXTURES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SealedSessionRecord)
}

function folded(name: string): FoldedSession {
  return foldAll(name, records(name))
}

describe('folded-view:金样的形', () => {
  it('基本一轮:一条用户消息、一条助手消息;思考与正文按块进 contentParts,正文拼成 content', () => {
    const view = foldedView(folded('basic-turn'))
    expect(view.activeMessageId).toBeUndefined()
    expect(view.messages.map((m) => [m.id, m.role])).toEqual([
      ['m1', 'user'],
      ['r1', 'assistant'],
    ])
    expect(view.messages[0]).toMatchObject({ content: '你好', timestamp: 1002, eventSeq: 3 })
    const reply = view.messages[1]!
    expect(reply.content).toBe('你好!')
    expect(reply.contentParts).toEqual([
      { type: 'reasoning', content: '用户在打招呼', turnIndex: 0 },
      { type: 'text', content: '你好!', turnIndex: 0 },
    ])
    expect(reply).toMatchObject({ provider: 'deepseek', model: 'deepseek-chat' })
    expect(reply.isStreaming).toBeUndefined()
    expect(reply.toolCalls).toBeUndefined()
  })

  it('编码一轮:工具只画名字与状态,经 steps 落在它那次请求之后;下一次请求的正文 turnIndex 是 1', () => {
    const reply = foldedView(folded('coding-tools')).messages.find((m) => m.role === 'assistant')!
    expect(reply.toolCalls).toEqual([
      expect.objectContaining({ id: 't1', toolId: 'read', toolName: 'read', arguments: {}, status: 'completed' }),
    ])
    expect(reply.steps).toEqual([
      expect.objectContaining({ id: 't1', type: 'tool-call', title: 'read', status: 'completed', turnIndex: 0, toolCallId: 't1' }),
    ])
    expect(reply.contentParts).toContainEqual({ type: 'text', content: 'a 等于 1。', turnIndex: 1 })
  })

  it('被拒 / 中止 / 出错三种收场:被拒与出错带 errorDetails,中止只是不再在长', () => {
    const byId = new Map(foldedView(folded('rejected-aborted-error')).messages.map((m) => [m.id, m]))
    expect(byId.get('r1')).toMatchObject({ errorDetails: '预算用尽' })
    expect(byId.get('r2')?.isStreaming).toBeUndefined()
    expect(byId.get('r2')?.errorDetails).toBeUndefined()
    expect(byId.get('r2')?.content).toBe('写到一半')
    expect(byId.get('r3')).toMatchObject({ errorDetails: 'boom' })
  })

  it('只取根分支,删了的不画(分支上的「第二句改」与删掉的「第二句」都不在)', () => {
    const view = foldedView(folded('compact-branch-meta'))
    expect(view.messages.map((m) => m.content)).toEqual(['第一句'])
  })

  it('每一份金样都摆得出来:每条都有 id / role / content / timestamp,且只出根分支上没删的', () => {
    const names = readdirSync(FIXTURES).filter((f) => f.endsWith('.jsonl')).map((f) => f.replace(/\.jsonl$/, ''))
    expect(names.length).toBeGreaterThan(5)
    for (const name of names) {
      const session = folded(name)
      const view = foldedView(session)
      const ids = new Set(view.messages.map((m) => m.id))
      for (const message of session.messages) {
        if (message.deleted || message.branchId !== 'main') expect(ids.has(message.id)).toBe(false)
      }
      for (const message of view.messages) {
        expect(typeof message.id).toBe('string')
        expect(['user', 'assistant']).toContain(message.role)
        expect(typeof message.content).toBe('string')
        expect(typeof message.timestamp).toBe('number')
      }
    }
  })
})

describe('folded-view:身份稳定', () => {
  it('同一份折账摆两遍:每一条都是同一个对象', () => {
    const session = folded('basic-turn')
    const a = foldedView(session).messages
    const b = foldedView(session).messages
    expect(b).toHaveLength(a.length)
    b.forEach((message, i) => expect(message).toBe(a[i]))
  })

  it('再折一条不动消息的记录(改名):消息对象原样;再折一条动助手消息的记录:只有那一条换了', () => {
    const before = folded('basic-turn')
    const first = foldedView(before).messages
    const renamed = fold(before, { seq: 10, time: 1010, type: 'session/renamed', data: { title: '新名字', by: 'user' } } as SealedSessionRecord)
    const second = foldedView(renamed).messages
    second.forEach((message, i) => expect(message).toBe(first[i]))

    const asked = fold(renamed, { seq: 11, time: 1011, type: 'message/user', data: { id: 'm2', branchId: 'main', content: '再问', attachments: [], source: 'user' } } as SealedSessionRecord)
    const started = fold(asked, {
      seq: 12, time: 1012, type: 'run/start',
      data: { runId: 'r2', branchId: 'main', userMessageId: 'm2', origin: { sessionId: 'basic', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } },
    } as SealedSessionRecord)
    const third = foldedView(started)
    expect(third.activeMessageId).toBe('r2')
    expect(third.messages[0]).toBe(first[0])
    expect(third.messages[1]).toBe(first[1])
    expect(third.messages[3]).toMatchObject({ id: 'r2', isStreaming: true })
  })

  it('在飞的块盖在正在长的那条上:块没变就是同一个对象,块长了才换', () => {
    const base = folded('basic-turn')
    const asked = fold(base, { seq: 10, time: 1010, type: 'message/user', data: { id: 'm2', branchId: 'main', content: '再问', attachments: [], source: 'user' } } as SealedSessionRecord)
    const session = fold(asked, {
      seq: 11, time: 1011, type: 'run/start',
      data: { runId: 'r2', branchId: 'main', userMessageId: 'm2', origin: { sessionId: 'basic', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } },
    } as SealedSessionRecord)
    const chunk = (text: string, seq: number): LivePart => ({ runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', text, seq })
    const a = foldedView(session, [chunk('ec', 1)])
    const b = foldedView(session, [chunk('ec', 1)])
    expect(a.messages[3]).toBe(b.messages[3])
    expect(a.messages[3]).toMatchObject({ content: 'ec', isStreaming: true })
    const c = foldedView(session, [chunk('echo', 2)])
    expect(c.messages[3]).not.toBe(a.messages[3])
    expect(c.messages[3]?.content).toBe('echo')
    // 别的消息不受在飞块影响。
    expect(c.messages[0]).toBe(projectFoldedMessage(session.messages[0]!))
  })

  it('在飞的工具参数画成一张「参数还在流」的卡', () => {
    const base = folded('basic-turn')
    const asked = fold(base, { seq: 10, time: 1010, type: 'message/user', data: { id: 'm2', branchId: 'main', content: '跑一下', attachments: [], source: 'user' } } as SealedSessionRecord)
    const session = fold(asked, {
      seq: 11, time: 1011, type: 'run/start',
      data: { runId: 'r2', branchId: 'main', userMessageId: 'm2', origin: { sessionId: 'basic', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } },
    } as SealedSessionRecord)
    const view = foldedView(session, [{ runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'tool_input', text: '{"comm', seq: 1, tool: { id: 'c1', name: 'bash' } }])
    expect(view.messages[3]?.toolCalls).toEqual([expect.objectContaining({ id: 'c1', toolName: 'bash', status: 'input-streaming' })])
  })
})
