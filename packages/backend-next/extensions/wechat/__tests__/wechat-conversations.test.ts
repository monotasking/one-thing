import { describe, expect, it } from 'vitest'
import type { SessionCard } from '@onething/contract/session'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { failureReply, finalTextOf } from '@onething/contract/session-turns'
import { currentOf } from '../wechat-conversations.js'

const card = (id: string, createdAt: number, extra: Partial<SessionCard> = {}): SessionCard => ({
  id, kind: 'chat', spaceId: 'default', title: id, workdir: null, parentSessionId: null, ordinal: null, channel: { id: 'wechat', peer: { kind: 'user', id: 'wx-1' } },
  providerId: null, modelId: null, pinned: false, archived: false, deleted: false, createdAt, updatedAt: createdAt, lastSeq: 1, ...extra,
})

describe('当前会话 currentOf', () => {
  it('取最新建的(按 createdAt,不按最近更新);跳过归档与删除;一个都没有答 null', () => {
    expect(currentOf([card('a', 1, { updatedAt: 99 }), card('b', 2)])?.id).toBe('b')
    expect(currentOf([card('a', 1), card('b', 2, { archived: true })])?.id).toBe('a')
    expect(currentOf([card('a', 1), card('b', 2, { deleted: true })])?.id).toBe('a')
    expect(currentOf([card('a', 1, { archived: true })])).toBeNull()
    expect(currentOf([])).toBeNull()
  })
})

describe('回复的文字', () => {
  const assistant = (parts: FoldedAssistantMessage['parts']): FoldedAssistantMessage => ({
    role: 'assistant', id: 'r', seq: 1, time: 0, branchId: 'main', userMessageId: 'u', origin: { sessionId: 's', messageId: 'u' }, providerId: 'p', modelId: 'm', environmentBlocks: [],
    status: 'completed', parts, usage: null, requests: 2, readThrough: [], error: null, rejectedReason: null, deleted: false,
  })

  it('finalTextOf 只取最后一次请求的文字块(前面带工具调用那次的过渡话不发),思考块不算', () => {
    expect(finalTextOf(assistant([
      { kind: 'text', requestIndex: 0, content: '我查一下', truncated: false },
      { kind: 'reasoning', requestIndex: 1, content: '想', truncated: false },
      { kind: 'text', requestIndex: 1, content: '答案是', truncated: false },
      { kind: 'text', requestIndex: 1, content: ' 42', truncated: false },
    ]))).toBe('答案是 42')
    expect(finalTextOf(assistant([]))).toBe('')
  })

  it('failureReply 只留原因的第一句、最多 60 字;没有原因写「原因不明」', () => {
    expect(failureReply('服务商答 503。稍后再试')).toBe('这一轮没成:服务商答 503')
    expect(failureReply('被中止了')).toBe('这一轮没成:被中止了')
    expect(failureReply('长'.repeat(100))).toBe(`这一轮没成:${'长'.repeat(60)}`)
    expect(failureReply('  ')).toBe('这一轮没成:原因不明')
  })
})
