import { describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage, FoldedUserMessage } from '../session-fold.js'
import { blobPlaceholder, clipChars, contentText, firstLineOf, formatLocalTime, turnIndexOf, turnsOf } from '../session-turns.js'

const user = (id: string, over: Partial<FoldedUserMessage> = {}): FoldedUserMessage => ({ role: 'user', id, seq: 0, time: 10, branchId: 'main', content: id, attachments: [], source: 'user', origin: { sessionId: 's', messageId: id }, deleted: false, ...over })
const assistant = (id: string, over: Partial<FoldedAssistantMessage> = {}): FoldedAssistantMessage => ({
  role: 'assistant', id, seq: 0, time: 20, branchId: 'main', userMessageId: '', origin: { sessionId: 's', messageId: '' }, providerId: 'p', modelId: 'm', environmentBlocks: [],
  status: 'completed', parts: [], usage: null, requests: 1, readThrough: [], error: null, rejectedReason: null, deleted: false, ...over,
})

describe('按轮切与两头共用的小件', () => {
  it('turnsOf:一轮 = 一条用户消息加它后面的助手消息;删了的不算;开头没有用户消息的助手消息单成一轮,id 与时间取它自己的', () => {
    const turns = turnsOf([assistant('a0', { time: 5 }), user('u1'), assistant('a1'), assistant('a1b'), user('gone', { deleted: true }), assistant('a-gone', { deleted: true }), user('u2'), assistant('a2')])
    expect(turns.map((turn) => [turn.id, turn.time, turn.user?.id ?? null, turn.assistants.map((m) => m.id)])).toEqual([
      ['a0', 5, null, ['a0']],
      ['u1', 10, 'u1', ['a1', 'a1b']],
      ['u2', 10, 'u2', ['a2']],
    ])
    expect([turnIndexOf(turns, 'u1'), turnIndexOf(turns, 'a1b'), turnIndexOf(turns, 'a0'), turnIndexOf(turns, 'gone')]).toEqual([1, 1, 0, -1])
  })

  it('firstLineOf 取第一个非空行并去掉两头空白;clipChars 按码点截,超了留 max − 1 个字加省略号', () => {
    expect(firstLineOf('\n  \n  第一行  \n第二行')).toBe('第一行')
    expect(firstLineOf('')).toBe('')
    expect(clipChars('字'.repeat(80), 80)).toBe('字'.repeat(80))
    expect(clipChars('字'.repeat(81), 80)).toBe(`${'字'.repeat(79)}…`)
    expect(clipChars('😀'.repeat(80), 80)).toBe('😀'.repeat(80))
    expect(Array.from(clipChars('😀'.repeat(100), 80))).toHaveLength(80)
  })

  it('formatLocalTime 是本地时间 MM-DD HH:MM;正文存在 blob 里时两种引用写法都答同一句带字节数的提示', () => {
    expect(formatLocalTime(new Date(2026, 0, 5, 7, 3).getTime())).toBe('01-05 07:03')
    expect(blobPlaceholder(70_000)).toBe('[长文本 70000 字节,存在 blob 里,这里读不到]')
    expect([contentText('原文'), contentText({ ref: { hash: 'h', bytes: 70_000 } }), contentText({ hash: 'h', bytes: 70_000 })]).toEqual(['原文', blobPlaceholder(70_000), blobPlaceholder(70_000)])
  })
})
