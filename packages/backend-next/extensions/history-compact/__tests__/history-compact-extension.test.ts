import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { COMPACTED_MESSAGE_ID_PREFIX } from '@onething/contract/stages'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { clampMaxTokens, DEFAULT_MAX_OUTPUT_TOKENS, historyCompactExtension } from '../history-compact-extension.js'
import { isSummary, messageText, splitTurns } from '../history-compact-turns.js'

const SCENARIO_TIMEOUT_MS = 20_000

let world: World
beforeEach(async () => {
  world = await buildWorld({ extensions: [historyCompactExtension] })
  await world.settings.patch('history-compact', { threshold: 0.55 })
})
afterEach(async () => { await world.dispose() })

const say = (n: number): string => `第${n}轮 ${'x'.repeat(600)}`
const text = (m: { content: readonly { kind: string; text?: string }[] } | undefined): string => m?.content.map((p) => (p.kind === 'text' ? p.text ?? '' : '')).join('') ?? ''
const summaryRequests = () => world.fake.requests.filter((r) => r.system.startsWith('你把一段对话压成摘要'))

describe('上下文压缩扩展', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('用真实 token 校准的估算越线才压;保留最近 4 轮,之前的连环境块、工具调用与结果一起写进转录;再压一次时新摘要的转录含上一份摘要;落点与摘要落账,本次请求就用上', async () => {
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'FILE-CONTENT-MARK')
    world.fake.script([
      { parts: [{ kind: 'text', text: 'ok1' }] },
      { parts: [{ kind: 'text', text: 'ok2' }] },
      { toolCalls: [{ id: 't3', name: 'read', args: { path: 'a.txt' } }] }, { parts: [{ kind: 'text', text: 'ok3' }] },
      { parts: [{ kind: 'text', text: 'ok4' }] },
      { parts: [{ kind: 'text', text: 'ok5' }] },
      { parts: [{ kind: 'text', text: 'S1' }] }, { parts: [{ kind: 'text', text: 'ok6' }] },
      { parts: [{ kind: 'text', text: 'ok7' }] },
      { parts: [{ kind: 'text', text: 'S2' }] }, { parts: [{ kind: 'text', text: 'ok8' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    for (let n = 1; n <= 5; n++) {
      await session.send({ text: say(n) })
      expect((await session.idle())?.outcome).toBe('completed')
    }
    expect(summaryRequests()).toHaveLength(0)
    expect((await session.records()).some((r) => r.type === 'session/compacted')).toBe(false)

    await session.send({ text: say(6) })
    expect((await session.idle())?.outcome).toBe('completed')
    const first = summaryRequests()
    expect(first).toHaveLength(1)
    const transcript1 = text(first[0].messages[0])
    expect(transcript1).toContain('第1轮')
    expect(transcript1).toContain('第2轮')
    expect(transcript1).not.toContain('第3轮')
    expect(first[0].params.maxTokens).toBe(1_000)
    const compacted = (await session.records()).filter((r) => r.type === 'session/compacted').map((r) => r.data as { throughMessageId: string; summary: string; by: string })
    const turn2 = session.fold().messages.filter((m) => m.role === 'assistant')[1]
    expect(compacted).toEqual([{ throughMessageId: turn2?.id, summary: '[此前对话的摘要]\nS1', by: 'ext:history-compact' }])
    const turnRequest = world.fake.requests.at(-1)!
    const users = turnRequest.messages.filter((m) => m.role === 'user').map(text)
    expect(users[0]).toBe('[此前对话的摘要]\nS1')
    expect(users.slice(1).map((u) => u.slice(0, 3))).toEqual(['第3轮', '第4轮', '第5轮', '第6轮'])

    await session.send({ text: say(7) })
    expect((await session.idle())?.outcome).toBe('completed')
    await session.send({ text: say(8) })
    expect((await session.idle())?.outcome).toBe('completed')
    const second = summaryRequests()
    expect(second).toHaveLength(2)
    const transcript2 = text(second[1].messages[0])
    expect(transcript2).toContain('此前摘要:\nS1')
    expect(transcript2).toContain('第3轮')
    expect(transcript2).toContain('第4轮')
    expect(transcript2).toContain('[调用 read {"path":"a.txt"}]')
    expect(transcript2).toContain('FILE-CONTENT-MARK')
    expect(transcript2).not.toContain('第1轮')
    expect(transcript2).not.toContain('第5轮')
    const last = world.fake.requests.at(-1)!
    expect(last.messages.filter((m) => m.role === 'user').map(text).map((u) => u.slice(0, 12))).toEqual(['[此前对话的摘要]\nS2', '第5轮 xxxxxxxx', '第6轮 xxxxxxxx', '第7轮 xxxxxxxx', '第8轮 xxxxxxxx'])
    expect((await session.records()).filter((r) => r.type === 'session/compacted')).toHaveLength(2)
  })

  it('摘要请求失败:这一轮 failed、错误说明是压缩失败、主模型零请求;用户重发就重试;摘要期间中止:这一轮 aborted', async () => {
    world.fake.script([
      ...[1, 2, 3, 4, 5].map((n) => ({ parts: [{ kind: 'text' as const, text: `ok${n}` }] })),
      { fail: { name: 'Error', message: '网断了' } },
      { parts: [{ kind: 'text', text: 'S1' }] }, { parts: [{ kind: 'text', text: 'ok6' }] },
      { parts: [{ kind: 'text', text: '想一下' }], hangUntilAbort: true },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    for (let n = 1; n <= 5; n++) { await session.send({ text: say(n) }); await session.idle() }
    const before = world.fake.requests.length
    await session.send({ text: say(6) })
    expect((await session.idle())?.outcome).toBe('failed')
    expect((await session.records()).filter((r) => r.type === 'run/end').at(-1)?.data).toMatchObject({ outcome: 'failed', error: { message: expect.stringMatching(/history-compact.*压缩失败.*网断了/) } })
    expect(world.fake.requests.length - before).toBe(1)
    expect((await session.records()).some((r) => r.type === 'session/compacted')).toBe(false)

    await session.send({ text: say(6) })
    expect((await session.idle())?.outcome).toBe('completed')
    expect((await session.records()).filter((r) => r.type === 'session/compacted')).toHaveLength(1)

    await world.settings.patch('history-compact', { threshold: 0.5 })
    await session.send({ text: `${say(7)} ${'y'.repeat(2_000)}` })
    for (let i = 0; i < 200 && summaryRequests().length < 3; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(session.busy()).toBe(true)
    expect(session.abort('user')).toBe(true)
    expect((await session.idle())?.outcome).toBe('aborted')
    expect((await session.records()).filter((r) => r.type === 'session/compacted')).toHaveLength(1)
  })

  it('最近 4 轮本身就超线:不请摘要,这一轮直接失败并说明', async () => {
    world.fake.script([1, 2, 3, 4, 5, 6].map((n) => ({ parts: [{ kind: 'text' as const, text: `ok${n}` }] })))
    const session = await world.sessions.create({ workdir: world.workdir })
    let failedAt = 0
    for (let n = 1; n <= 6 && failedAt === 0; n++) {
      const before = world.fake.requests.length
      await session.send({ text: `第${n}轮 ${'x'.repeat(1_200)}` })
      if ((await session.idle())?.outcome === 'failed') {
        failedAt = n
        expect(world.fake.requests.length).toBe(before)
      }
    }
    expect(failedAt).toBeGreaterThan(0)
    expect(failedAt).toBeLessThanOrEqual(4)
    expect((await session.records()).filter((r) => r.type === 'run/end').at(-1)?.data).toMatchObject({ error: { message: expect.stringMatching(/最近 \d 轮本身就超出/) } })
    expect(summaryRequests()).toHaveLength(0)
  })

  it('夹法:缺省预留 64K 且不超过窗口 × (1 − 阈值);上游给了就照给;窗口塞不下就不填;环境块归后面那一轮,摘要归引言', () => {
    expect(DEFAULT_MAX_OUTPUT_TOKENS).toBe(65_536)
    expect(clampMaxTokens({ contextWindow: 1_048_576, maxOutputTokens: 393_216, threshold: 0.8, inputTokens: 656_504 })).toBe(65_536)
    expect(clampMaxTokens({ contextWindow: 128_000, maxOutputTokens: 131_072, threshold: 0.8, inputTokens: 0 })).toBe(25_600)
    expect(clampMaxTokens({ contextWindow: 1_048_576, maxOutputTokens: 393_216, threshold: 0.8, inputTokens: 656_504, requested: 200_000 })).toBe(200_000)
    expect(clampMaxTokens({ contextWindow: 8_000, maxOutputTokens: 1_000, threshold: 0.5, inputTokens: 500 })).toBe(1_000)
    expect(clampMaxTokens({ contextWindow: 8_000, maxOutputTokens: 1_000, threshold: 0.5, inputTokens: 6_500 })).toBe(476)
    expect(clampMaxTokens({ contextWindow: 8_000, maxOutputTokens: 1_000, threshold: 0.5, inputTokens: 7_500 })).toBeNull()
    const t = (id: string, role: 'system' | 'user' | 'assistant') => ({ id, role, content: [{ kind: 'text' as const, text: id }] })
    const split = splitTurns([t(`${COMPACTED_MESSAGE_ID_PREFIX}3`, 'user'), t('r1#environment', 'system'), t('u1', 'user'), t('r1', 'assistant'), t('r2#environment', 'system'), t('u2', 'user')], new Set(['u1', 'r1', 'u2']))
    expect(split.lead.map((m) => m.id)).toEqual([`${COMPACTED_MESSAGE_ID_PREFIX}3`])
    expect(split.turns.map((turn) => [turn.messages.map((m) => m.id), turn.throughMessageId])).toEqual([[['r1#environment', 'u1', 'r1'], 'r1'], [['r2#environment', 'u2'], 'u2']])
  })

  it('isSummary 只认 id 前缀 COMPACTED_MESSAGE_ID_PREFIX 的用户消息,不看正文', () => {
    const user = (id: string, text: string) => ({ id, role: 'user' as const, content: [{ kind: 'text' as const, text }] })
    expect(isSummary(user(`${COMPACTED_MESSAGE_ID_PREFIX}7`, '此前 3 轮已滚出上下文。'))).toBe(true)
    expect(isSummary(user(`${COMPACTED_MESSAGE_ID_PREFIX}7`, ''))).toBe(true)
    expect(isSummary(user('m1', '[此前对话的摘要]\nS1'))).toBe(false)
    expect(isSummary({ id: `${COMPACTED_MESSAGE_ID_PREFIX}7`, role: 'system', content: [] })).toBe(false)
  })

  it('转录里工具结果带的图写成「[附件 名字]」,不把图片数据写进摘要请求', () => {
    const media = { kind: 'image' as const, mime: 'image/png', name: 'look 的图片 1', data: 'iVBORw0KGgo=' }
    const text = messageText({ id: 'm1', role: 'user', content: [{ kind: 'tool_result', toolUseId: 't1', content: '树', isError: false, media: [media] }] })
    expect(text).toBe('[工具结果 t1]\n树\n[附件 look 的图片 1]')
  })
})
