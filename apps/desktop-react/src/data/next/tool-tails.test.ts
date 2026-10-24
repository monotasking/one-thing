import { foldAll } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { describe, expect, it } from 'vitest'
import { TOOL_TAIL_BUFFER_CHARS, ToolTails, terminalTail, toolOutputOf, type ToolOutputFrame } from './tool-tails'

/**
 * 工具输出尾巴(S4-b 笔 6a):终端原样字节清洗成最后三行、按 seq 收批(跳号照接)、落账 / 收场撤下、落过账的不复活、
 * 整份 `get` 之后只撤折账能确认的。机器层面的进料在 `chat-machine-next.test.ts`。
 */

const frame = (seq: number, text: string, toolCallId = 'c1', runId = 'r1'): ToolOutputFrame => ({ sessionId: 's', runId, toolCallId, seq, text })
const rec = (seq: number, type: string, data: Record<string, unknown>) => ({ seq, time: seq, type, data }) as SealedSessionRecord

describe('terminalTail', () => {
  it('去掉颜色与光标控制、\\r\\n 当换行、一行里的 \\r 只留最后一次写的;末尾空行不算;只留最后 N 行', () => {
    const raw = 'one\r\n\u001b[1mtwo\u001b[0m\r\n\u001b]0;标题\u0007three\r\n10%\r50%\r100%\r\nlast\r\n\r\n'
    expect(terminalTail(raw, 3)).toBe('three\n100%\nlast')
    expect(terminalTail(raw, 10)).toBe('one\ntwo\nthree\n100%\nlast')
    expect(terminalTail('', 3)).toBe('')
    expect(terminalTail('半截\u001b[3', 3)).toBe('半截[3')
    expect(terminalTail('半截\u001b[31m红', 3)).toBe('半截红')
  })
})

describe('ToolTails', () => {
  it('收批:第一批起就有尾巴;不大于已知 seq 的丢;跳号照接(掉线期间的补不回来);尾巴只留最后三行,at 是收到的时刻', () => {
    const tails = new ToolTails()
    expect(tails.push(frame(1, 'tick-1\r\n'), 10)).toBe(true)
    expect(tails.map.get('c1')).toMatchObject({ runId: 'r1', seq: 1, outputTail: 'tick-1', at: 10 })
    expect(tails.push(frame(1, 'tick-1\r\n'), 11)).toBe(false)
    expect(tails.push(frame(4, 'tick-2\r\ntick-3\r\ntick-4\r\n'), 12)).toBe(true)
    expect(tails.map.get('c1')).toMatchObject({ seq: 4, outputTail: 'tick-2\ntick-3\ntick-4', at: 12 })
    expect(tails.push(frame(3, 'late'), 13)).toBe(false)
  })

  it('落账撤下:toolCall/result 撤那一次、run/end 撤整轮;之后同一次调用、同一轮的迟到批一概不收', () => {
    const tails = new ToolTails()
    tails.push(frame(1, 'a\n', 'c1'), 1)
    tails.push(frame(1, 'b\n', 'c2'), 1)
    tails.push(frame(1, 'x\n', 'c9', 'r2'), 1)
    expect(tails.retire(rec(5, 'toolCall/result', { runId: 'r1', id: 'c1', result: { text: 'a' }, ok: true }))).toBe(true)
    expect(tails.push(frame(2, 'again\n', 'c1'), 2)).toBe(false)
    expect(tails.retire(rec(6, 'run/end', { runId: 'r1', outcome: 'aborted' }))).toBe(true)
    expect(tails.push(frame(2, 'more\n', 'c2'), 2)).toBe(false)
    expect([...tails.map.keys()]).toEqual(['c9'])
    expect(tails.retire(rec(7, 'part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: '' }))).toBe(false)
  })

  it('整份 get 之后:折账里已经有结果的撤、那一轮已经不在跑的撤,还在跑的留着', () => {
    const tails = new ToolTails()
    tails.push(frame(1, 'done\n', 'c1'), 1)
    tails.push(frame(1, 'live\n', 'c2'), 1)
    tails.push(frame(1, 'old\n', 'c3', 'r0'), 1)
    const fold = foldAll('s', [
      rec(1, 'ledger/opened', { ledger: 'session', version: 1, id: 's' }),
      rec(2, 'message/user', { id: 'u0', branchId: 'main', content: '旧', attachments: [], source: 'user' }),
      rec(3, 'run/start', { runId: 'r0', branchId: 'main', userMessageId: 'u0', origin: { sessionId: 's', messageId: 'u0' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
      rec(4, 'run/end', { runId: 'r0', outcome: 'completed' }),
      rec(5, 'message/user', { id: 'u1', branchId: 'main', content: '跑', attachments: [], source: 'user' }),
      rec(6, 'run/start', { runId: 'r1', branchId: 'main', userMessageId: 'u1', origin: { sessionId: 's', messageId: 'u1' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
      rec(7, 'toolCall/call', { runId: 'r1', requestIndex: 0, id: 'c1', toolId: 'bash', args: {} }),
      rec(8, 'toolCall/result', { runId: 'r1', id: 'c1', result: { text: 'done' }, ok: true }),
      rec(9, 'toolCall/call', { runId: 'r1', requestIndex: 0, id: 'c2', toolId: 'bash', args: {} }),
    ])
    expect(tails.pruneAgainst(fold)).toBe(true)
    expect([...tails.map.keys()]).toEqual(['c2'])
    expect(tails.push(frame(2, 'x', 'c1'), 2)).toBe(false)
  })

  it('每次调用只攒最近一段原样输出(从整行处切),尾巴照样对', () => {
    const tails = new ToolTails()
    const lines = Array.from({ length: 2000 }, (_, i) => `line-${i}`).join('\r\n')
    tails.push(frame(1, `${lines}\r\n`), 1)
    expect(tails.map.get('c1')?.outputTail).toBe('line-1997\nline-1998\nline-1999')
    expect((tails.map.get('c1') as unknown as { raw: string }).raw.length).toBeLessThanOrEqual(TOOL_TAIL_BUFFER_CHARS)
  })

  it('载荷形不对就不认', () => {
    expect(toolOutputOf({ sessionId: 's', runId: 'r', toolCallId: 'c', seq: 1, text: 'x' })).toEqual({ sessionId: 's', runId: 'r', toolCallId: 'c', seq: 1, text: 'x' })
    expect(toolOutputOf({ sessionId: 's', runId: 'r', seq: 1, text: 'x' })).toBeUndefined()
    expect(toolOutputOf(null)).toBeUndefined()
  })
})
