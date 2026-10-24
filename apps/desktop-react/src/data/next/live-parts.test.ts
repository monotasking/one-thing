import { foldAll } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { describe, expect, it } from 'vitest'
import type { LivePart } from './folded-view'
import { LiveParts, liveKeyOf } from './live-parts'

/**
 * 在飞表(S4-b 笔 4):按 seq 接帧、落账撤块、吃后端那一份时没列着的留着、落过账的不复活、整份 `get` 之后只撤
 * 折账能确认的。机器层面的补齐流程在 `chat-machine-next.test.ts`。
 */

const text = (text: string, seq: number, partIndex = 0, runId = 'r1'): LivePart => ({ runId, requestIndex: 0, partIndex, kind: 'text', text, seq })
const toolInput = (args: string, seq: number, id = 'c1', partIndex = 1): LivePart => ({
  runId: 'r1', requestIndex: 0, partIndex, kind: 'tool_input', text: args, seq, tool: { id, name: 'bash' },
})
const rec = (seq: number, type: string, data: Record<string, unknown>) => ({ seq, time: seq, type, data }) as SealedSessionRecord

describe('LiveParts', () => {
  it('帧:第一帧 seq 1;不大于已知的丢、正好大一的接、跳号的交回 gap 且什么都不改;没见过的块收到更大的 seq 也是跳号', () => {
    const live = new LiveParts()
    expect(live.chunk(text('ab', 2))).toBe('gap')
    expect(live.size).toBe(0)
    expect(live.chunk(text('ab', 1))).toBe('applied')
    expect(live.chunk(text('ab', 1))).toBe('stale')
    expect(live.chunk(text('cd', 2))).toBe('applied')
    expect(live.chunk(text('zz', 4))).toBe('gap')
    expect(live.get(liveKeyOf('r1', 0, 0))).toMatchObject({ text: 'abcd', seq: 2 })
  })

  it('落账撤块:part/end 撤那一块,toolCall/call 撤那只工具的参数块,run/end 撤整轮;之后同一块的帧与应答一概不收', () => {
    const live = new LiveParts()
    live.chunk(text('ab', 1))
    live.chunk(toolInput('{"c', 1))
    live.chunk(text('x', 1, 2))
    expect(live.retire(rec(5, 'part/end', { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'text', content: 'ab' }))).toBe(true)
    expect(live.chunk(text('c', 2))).toBe('ended')
    expect(live.retire(rec(6, 'toolCall/call', { runId: 'r1', requestIndex: 0, id: 'c1', toolId: 'bash', args: {} }))).toBe(true)
    expect(live.chunk(toolInput('md"}', 2))).toBe('ended')
    expect(live.adopt({ runId: 'r1', parts: [{ requestIndex: 0, partIndex: 0, kind: 'text', text: 'ab', seq: 1 }] })).toEqual(new Set())
    expect(live.retire(rec(7, 'run/end', { runId: 'r1', outcome: 'completed' }))).toBe(true)
    expect(live.size).toBe(0)
    expect(live.chunk(text('y', 1, 3))).toBe('ended')
  })

  it('吃后端那一份:列着的换成后端的文字与 seq,没列着的原样留着;答列了哪几块', () => {
    const live = new LiveParts()
    live.chunk(text('ab', 1))
    live.chunk(text('留着', 1, 1))
    const listed = live.adopt({ runId: 'r1', parts: [{ requestIndex: 0, partIndex: 0, kind: 'text', text: 'abcdef', seq: 3 }] })
    expect(listed).toEqual(new Set([liveKeyOf('r1', 0, 0)]))
    expect(live.get(liveKeyOf('r1', 0, 0))).toMatchObject({ text: 'abcdef', seq: 3 })
    expect(live.get(liveKeyOf('r1', 0, 1))).toMatchObject({ text: '留着', seq: 1 })
    expect(live.adopt(null)).toEqual(new Set())
  })

  it('整份 get 之后:那一轮已不在跑的全撤;还在跑的只撤折账里逐字有了的那一块与参数已经有了的工具,别的留着', () => {
    const records = [
      rec(1, 'ledger/opened', { sessionId: 's', kind: 'chat', spaceId: 'default' }),
      rec(2, 'message/user', { id: 'u1', branchId: 'main', content: 'hi', attachments: [], source: 'user' }),
      rec(3, 'run/start', { runId: 'r1', branchId: 'main', userMessageId: 'u1', origin: { sessionId: 's', messageId: 'u1' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
      rec(4, 'part/end', { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'text', content: 'ab', startedAt: 1, endedAt: 2 }),
      rec(5, 'toolCall/call', { runId: 'r1', requestIndex: 0, id: 'c1', toolId: 'bash', args: {} }),
    ]
    const live = new LiveParts()
    live.chunk(text('ab', 1))
    live.chunk(toolInput('{}', 1))
    live.chunk(text('还在长', 1, 2))
    live.chunk(text('别的轮', 1, 0, 'r0'))
    expect(live.pruneAgainst(foldAll('s', records))).toBe(true)
    expect([...live.values()].map((part) => part.text)).toEqual(['还在长', '别的轮'])
    live.pruneAgainst(foldAll('s', [...records, rec(6, 'run/end', { runId: 'r1', outcome: 'completed' })]))
    expect([...live.values()].map((part) => part.text)).toEqual(['别的轮'])
  })
})
