import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { clampMaxTokens, historyCompactExtension, estimateTokens } from '../history-compact-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [historyCompactExtension] }) })
afterEach(async () => { await world.dispose() })

const firstText = (m: { content: readonly { kind: string; text?: string }[] } | undefined): string => (m?.content[0]?.kind === 'text' ? (m.content[0].text ?? '') : '')

describe('上下文压缩扩展', () => {
  it('历史越过窗口阈值就把最近 keepLast 条之前的对话压成摘要;核心按落点切片,本次请求就用上;maxTokens 按窗口剩余夹', async () => {
    await world.settings.patch('history-compact', { threshold: 0.8, keepLast: 2 })
    world.fake.script([
      { parts: [{ kind: 'text', text: 'ok' }] },
      { parts: [{ kind: 'text', text: 'SUMMARY of a' }] },
      { parts: [{ kind: 'text', text: 'ok2' }] },
      { parts: [{ kind: 'text', text: 'ok3' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: 'a'.repeat(12_000) })
    await session.idle()
    expect(world.fake.requests[0]?.params.maxTokens).toBe(1_000)
    expect((await session.records()).some((r) => r.type === 'session/compacted')).toBe(false)

    const second = await session.send({ text: 'b'.repeat(14_000) })
    await session.idle()
    await world.host.settled()
    const summaryRequest = world.fake.requests[1]
    expect(summaryRequest?.system).toMatch(/摘要/)
    expect(summaryRequest?.params.maxTokens).toBe(1_024)
    expect(firstText(summaryRequest?.messages[0])).toMatch(/^user: a{12000}$/)
    const compacted = (await session.records()).find((r) => r.type === 'session/compacted')
    const firstUserId = session.fold().messages[0]?.id
    expect(compacted?.data).toEqual({ throughMessageId: firstUserId, summary: 'SUMMARY of a', by: 'ext:history-compact' })
    const turnRequest = world.fake.requests[2]
    const nonSystem = turnRequest?.messages.filter((m) => m.role !== 'system') ?? []
    expect(firstText(nonSystem[0])).toBe('[此前对话的摘要]\nSUMMARY of a')
    expect(nonSystem.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(firstText(nonSystem[2])).toBe('b'.repeat(14_000))
    expect(turnRequest?.params.maxTokens).toBe(1_000)
    expect((session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant' && m.id === second.runId))?.parts[0]).toMatchObject({ kind: 'text', content: 'ok2' })

    await world.settings.patch('history-compact', { threshold: 0.95 })
    await session.send({ text: 'c'.repeat(9_000) })
    await session.idle()
    const third = world.fake.requests[3]
    expect(third?.params.maxTokens).toBeGreaterThan(0)
    expect(third?.params.maxTokens).toBeLessThan(1_000)
    expect((await session.records()).filter((r) => r.type === 'session/compacted')).toHaveLength(1)
  })

  it('估算器与夹法:中文 1.8 字一个 token、其余 4 字;窗口塞不下就不填', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('abcd'.repeat(10))).toBe(10)
    expect(estimateTokens('一二三四五六七八九')).toBe(5)
    expect(clampMaxTokens({ contextWindow: 8_000, maxOutputTokens: 1_000, inputTokens: 500 })).toBe(1_000)
    expect(clampMaxTokens({ contextWindow: 8_000, maxOutputTokens: 1_000, inputTokens: 6_500 })).toBe(476)
    expect(clampMaxTokens({ contextWindow: 8_000, maxOutputTokens: 1_000, inputTokens: 7_500 })).toBeNull()
  })
})
