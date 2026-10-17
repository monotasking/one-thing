import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import { defineExtension } from '@onething/backend-next/extension'
import { createStderrLogger } from '@onething/backend-next/logging'
import { assembleBackend, type Backend } from '../../../backend.js'
import type { Session } from '../../../session/session.js'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { historyCompactExtension } from '../history-compact-extension.js'
import { EMPTY_INDEX, HISTORY_COMPACT_INDEX_RECORD, entryOf, firstLine, formatTime, mergeIndex, renderEntry, renderIndex, type HistoryIndex, type IndexEntry } from '../history-compact-index.js'
import { DEFAULT_STRATEGY, HISTORY_COMPACT_SETTINGS_VERSION, indexLines, migrateHistoryCompactSettings, type HistoryCompactSettings } from '../history-compact-settings.js'
import { SUMMARY_SYSTEM } from '../history-compact-summary.js'
import { rollOut, rollableCount, splitTurns } from '../history-compact-turns.js'

const SCENARIO_TIMEOUT_MS = 20_000

let purposes: string[]
const purposeProbe = defineExtension({
  manifest: { id: 'purpose-probe', name: '请求用途探针', version: '0.0.0', description: '测试用:记下每次请求的 purpose。' },
  activate(api) { api.stages.observe('request.after', (request) => { purposes.push(request.purpose) }) },
})

const ask = (n: number): string => (n === 1 ? `第1轮 ${'y'.repeat(120)}\n${'x'.repeat(300)}` : `第${n}轮\n${'x'.repeat(300)}`)
const text = (m: { content: readonly { kind: string; text?: string }[] } | undefined): string => m?.content.map((p) => (p.kind === 'text' ? p.text ?? '' : '')).join('') ?? ''
const auxPurposes = (): string[] => purposes.filter((p) => p !== 'turn')
const summaries = async (session: Session): Promise<string[]> => (await session.records()).filter((r) => r.type === 'session/compacted').map((r) => (r.data as { summary: string }).summary)
const indexRecords = async (session: Session): Promise<Array<HistoryIndex & { throughMessageId: string }>> =>
  (await session.records()).filter((r) => r.type === HISTORY_COMPACT_INDEX_RECORD).map((r) => r.data as HistoryIndex & { throughMessageId: string })

describe('目录压缩:project 会话的历史越线时由程序写目录,不请模型', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let world: World
  beforeEach(async () => {
    purposes = []
    world = await buildWorld({ extensions: [historyCompactExtension, purposeProbe] })
    await world.settings.patch('history-compact', { threshold: 0.5, target: 0.4 })
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'A')
  })
  afterEach(async () => { await world.dispose() })

  async function chat(session: Session, from: number, to: number): Promise<void> {
    for (let n = from; n <= to; n++) {
      world.fake.script(n === 3
        ? [{ toolCalls: [{ id: 't3', name: 'read', args: { path: 'a.txt' } }] }, { parts: [{ kind: 'text', text: 'ok3\n第二行不进目录' }] }]
        : [{ parts: [{ kind: 'text', text: `ok${n}` }] }])
      world.clock.advance(60_000)
      await session.send({ text: ask(n) })
      expect((await session.idle())?.outcome).toBe('completed')
    }
  }

  it('越过高线一次滚到低线以下、至少留 4 轮;一轮一行、行数 = 滚出的轮数;session/compacted 一条;零辅助请求;之后几轮请求的前缀字节不变', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await chat(session, 1, 8)
    expect(await summaries(session)).toEqual([])

    await chat(session, 9, 9)
    const [summary, ...more] = await summaries(session)
    expect(more).toEqual([])
    const fold = session.fold()
    const times = fold.messages.filter((m) => m.role === 'user').map((m) => formatTime(m.time))
    expect(summary.split('\n')).toEqual([
      '此前 4 轮已滚出上下文:',
      `- [${times[0]}] 用户: 第1轮 ${'y'.repeat(75)}… → 助手: ok1`,
      `- [${times[1]}] 用户: 第2轮 → 助手: ok2`,
      `- [${times[2]}] 用户: 第3轮 → 助手: ok3 (工具 1 次)`,
      `- [${times[3]}] 用户: 第4轮 → 助手: ok4`,
    ])
    expect(new Set(times.slice(0, 4)).size).toBe(4)
    const compacted = (await session.records()).filter((r) => r.type === 'session/compacted').map((r) => r.data)
    const turn4 = fold.messages.filter((m) => m.role === 'assistant')[3]
    expect(compacted).toEqual([{ throughMessageId: turn4.id, summary, by: 'ext:history-compact' }])
    expect(await indexRecords(session)).toEqual([{ throughMessageId: turn4.id, entries: expect.any(Array), earlier: 0 }])

    const afterCompact = world.fake.requests.at(-1)!
    const users = afterCompact.messages.filter((m) => m.role === 'user').map(text)
    expect(users[0]).toBe(`[此前对话的摘要]\n${summary}`)
    expect(users.slice(1).map((u) => u.split('\n')[0])).toEqual(['第5轮', '第6轮', '第7轮', '第8轮', '第9轮'])
    const usage = (await session.records()).filter((r) => r.type === 'request/response').at(-1)?.data as { usage: { inputTokens: number } }
    expect(usage.usage.inputTokens).toBeLessThanOrEqual(8_000 * 0.4)
    expect(auxPurposes()).toEqual([])
    expect(world.fake.requests.some((r) => r.system === SUMMARY_SYSTEM)).toBe(false)

    const before = world.fake.requests.length
    await chat(session, 10, 11)
    const later = [afterCompact, ...world.fake.requests.slice(before)]
    expect(later).toHaveLength(3)
    for (let i = 1; i < later.length; i++) {
      expect(JSON.stringify(later[i].messages.slice(0, later[i - 1].messages.length))).toBe(JSON.stringify(later[i - 1].messages))
    }
    expect(await summaries(session)).toHaveLength(1)
    expect(auxPurposes()).toEqual([])
  })

  it('再次越线:目录只增 —— 上一次的行原样保留、这次滚出的轮追加在后面、行头计数累加;两次都零辅助请求', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await chat(session, 1, 13)
    const all = await summaries(session)
    expect(all).toHaveLength(2)
    const lines = all.map((s) => s.split('\n'))
    expect(lines.map((l) => l[0])).toEqual(['此前 4 轮已滚出上下文:', '此前 8 轮已滚出上下文:'])
    expect(lines.map((l) => l.length - 1)).toEqual([4, 8])
    expect(lines[1].slice(1, 5)).toEqual(lines[0].slice(1))
    expect(lines[1].slice(1).map((l) => /用户: (第\d+轮)/.exec(l)?.[1])).toEqual(Array.from({ length: 8 }, (_, i) => `第${i + 1}轮`))
    const records = await indexRecords(session)
    expect(records.map((r) => [r.entries.length, r.earlier])).toEqual([[4, 0], [8, 0]])
    expect(records[1].entries.slice(0, 4)).toEqual(records[0].entries)
    expect(records.map((r) => renderIndex(r))).toEqual(all)
    expect(auxPurposes()).toEqual([])
  })

  async function bigLastTurn(session: Session, lastChars: number): Promise<{ outcome: string | undefined; sentForLast: number }> {
    for (let n = 1; n <= 5; n++) {
      world.fake.script([{ parts: [{ kind: 'text', text: `ok${n}` }] }])
      await session.send({ text: `第${n}轮\n${'x'.repeat(400)}` })
      expect((await session.idle())?.outcome).toBe('completed')
    }
    world.fake.script([{ parts: [{ kind: 'text', text: 'ok6' }] }])
    const before = world.fake.requests.length
    await session.send({ text: `第6轮\n${'x'.repeat(lastChars)}` })
    const outcome = (await session.idle())?.outcome
    return { outcome, sentForLast: world.fake.requests.length - before }
  }

  it('滚到只剩最近 4 轮仍不低于高线:这一轮失败、错误说明是压缩失败、主模型零请求,不落 session/compacted 也不落目录记录', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    expect(await bigLastTurn(session, 3_000)).toEqual({ outcome: 'failed', sentForLast: 0 })
    expect((await session.records()).filter((r) => r.type === 'run/end').at(-1)?.data).toMatchObject({
      outcome: 'failed',
      error: { name: 'StageTransformError', message: expect.stringMatching(/history-compact.*压缩失败:滚到只剩最近 4 轮,加上目录仍超出模型窗口的 50%,请新开会话$/) },
    })
    expect(await summaries(session)).toEqual([])
    expect(await indexRecords(session)).toEqual([])
    expect(auxPurposes()).toEqual([])
  })

  it('滚到只剩最近 4 轮时在低线之上、高线之下:照常发,目录照记 —— 低线是目标不是要求', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    expect(await bigLastTurn(session, 1_900)).toEqual({ outcome: 'completed', sentForLast: 1 })
    const [summary, ...more] = await summaries(session)
    expect(more).toEqual([])
    expect(summary.split('\n')).toHaveLength(3)
    expect(summary).toMatch(/^此前 2 轮已滚出上下文:\n- \[[^\]]+\] 用户: 第1轮 → 助手: ok1\n- \[[^\]]+\] 用户: 第2轮 → 助手: ok2$/)
    expect(await indexRecords(session)).toHaveLength(1)
    const sent = world.fake.requests.at(-1)!
    expect(sent.messages.filter((m) => m.role === 'user').map((m) => text(m).split('\n')[0])).toEqual([`[此前对话的摘要]`, '第3轮', '第4轮', '第5轮', '第6轮'])
    const usage = (await session.records()).filter((r) => r.type === 'request/response').at(-1)?.data as { usage: { inputTokens: number } }
    expect(usage.usage.inputTokens).toBeGreaterThan(8_000 * 0.4)
    expect(auxPurposes()).toEqual([])
  })

  it('最近 4 轮本身就超高线:与摘要同一条规矩、同一句话,这一轮失败', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    let failedAt = 0
    for (let n = 1; n <= 6 && failedAt === 0; n++) {
      world.fake.script([{ parts: [{ kind: 'text', text: `ok${n}` }] }])
      await session.send({ text: `第${n}轮 ${'x'.repeat(1_200)}` })
      if ((await session.idle())?.outcome === 'failed') failedAt = n
    }
    expect(failedAt).toBeGreaterThan(0)
    expect(failedAt).toBeLessThanOrEqual(4)
    expect((await session.records()).filter((r) => r.type === 'run/end').at(-1)?.data).toMatchObject({ error: { message: expect.stringMatching(/压缩失败:最近 \d 轮本身就超出模型窗口的 50%/) } })
    expect(auxPurposes()).toEqual([])
  })

  it('按会话种类选策略:coding 会话请摘要(辅助请求 purpose history-compact),project 会话零辅助请求', async () => {
    const coding = await world.sessions.create({ workdir: world.workdir })
    world.fake.script([
      ...[1, 2, 3, 4, 5].map((n) => ({ parts: [{ kind: 'text' as const, text: `ok${n}` }] })),
      { parts: [{ kind: 'text', text: 'S1' }] }, { parts: [{ kind: 'text', text: 'ok6' }] },
    ])
    for (let n = 1; n <= 6; n++) {
      await coding.send({ text: `第${n}轮 ${'x'.repeat(600)}` })
      expect((await coding.idle())?.outcome).toBe('completed')
    }
    expect(auxPurposes()).toEqual(['history-compact'])
    expect(await summaries(coding)).toEqual(['S1'])
    expect(await indexRecords(coding)).toEqual([])

    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await chat(project, 1, 9)
    expect(await summaries(project)).toHaveLength(1)
    expect(auxPurposes()).toEqual(['history-compact'])
  })
})

describe('设置与日志', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let root: string
  let backend: Backend
  let fake: FakeProviderExports['provider']
  let logLines: string[]
  const settingsFile = () => path.join(root, 'store', 'settings.json')
  const warnings = (msg: string): Record<string, unknown>[] => logLines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((row) => row.level === 'warn' && row.msg === msg)
  async function assemble(): Promise<void> {
    logLines = []
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension, historyCompactExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, log: createStderrLogger('test', (line) => { logLines.push(line) }), http: false })
    fake = (backend.host.exportsOf('fake-provider') as FakeProviderExports).provider
  }
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-history-compact-')) })
  afterEach(async () => {
    await backend.dispose()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('版本 1 的 { enabled, threshold } 迁到版本 2:带上缺省 strategy 与 target,原有两格不变,文件跟着升版', async () => {
    await fs.mkdir(path.dirname(settingsFile()), { recursive: true })
    await fs.writeFile(settingsFile(), JSON.stringify({ 'history-compact': { version: 1, value: { enabled: false, threshold: 0.7 } } }))
    await assemble()
    const expected: HistoryCompactSettings = { enabled: false, threshold: 0.7, target: 0.5, strategy: { chat: 'summary', coding: 'summary', project: 'index' } }
    expect(backend.settings.get('history-compact')).toEqual(expected)
    await backend.dispose()
    expect(JSON.parse(await fs.readFile(settingsFile(), 'utf8'))['history-compact'].version).toBe(HISTORY_COMPACT_SETTINGS_VERSION)
    await assemble()
    expect(backend.settings.get('history-compact')).toEqual(expected)
    expect(migrateHistoryCompactSettings({ enabled: true, threshold: 0.6 }, 1)).toEqual({ enabled: true, threshold: 0.6, target: 0.5, strategy: DEFAULT_STRATEGY })
    expect(migrateHistoryCompactSettings({ target: 0.3 }, 2)).toEqual({ target: 0.3 })
  })

  it('target 不低于 threshold:记一行警告,目录策略的低线取 max(0.3, 高线 − 0.2),用户的高线照用;合规的一对原样用', async () => {
    const msg = 'target is not below threshold, index compaction lowers it'
    await assemble()
    expect(warnings(msg)).toEqual([])
    await backend.settings.patch('history-compact', { threshold: 0.6, target: 0.65 })
    expect(warnings(msg)).toMatchObject([{ threshold: 0.6, target: 0.65, using: 0.4 }])
    const settings = backend.settings.get<HistoryCompactSettings>('history-compact')
    expect(indexLines(settings)).toEqual({ threshold: 0.6, target: 0.4, crossed: true })
    expect(indexLines({ ...settings, threshold: 0.5, target: 0.5 })).toEqual({ threshold: 0.5, target: 0.3, crossed: true })
    expect(indexLines({ ...settings, threshold: 0.7, target: 0.7 })).toEqual({ threshold: 0.7, target: 0.5, crossed: true })
    expect(indexLines({ ...settings, threshold: 0.9, target: 0.7 })).toEqual({ threshold: 0.9, target: 0.7, crossed: false })
    await backend.dispose()
    await assemble()
    expect(warnings(msg)).toHaveLength(1)
  })

  it('策略随设置当场生效;上一次压缩是摘要(中途把 project 从摘要改成目录):目录从这次滚出的轮开始,上一份摘要不再进请求,记一行警告', async () => {
    await assemble()
    await backend.settings.patch('history-compact', { threshold: 0.5, target: 0.4, strategy: { ...DEFAULT_STRATEGY, project: 'summary' } })
    await fs.mkdir(path.join(root, 'workdir'), { recursive: true })
    const session = await backend.sessions.create({ kind: 'project', workdir: path.join(root, 'workdir') })
    fake.script([
      ...[1, 2, 3, 4, 5].map((n) => ({ parts: [{ kind: 'text' as const, text: `ok${n}` }] })),
      { parts: [{ kind: 'text', text: 'S1' }] }, { parts: [{ kind: 'text', text: 'ok6' }] },
    ])
    for (let n = 1; n <= 6; n++) {
      await session.send({ text: `第${n}轮 ${'x'.repeat(600)}` })
      expect((await session.idle())?.outcome).toBe('completed')
    }
    await backend.settings.patch('history-compact', { strategy: DEFAULT_STRATEGY })
    let n = 7
    while ((await session.records()).filter((r) => r.type === 'session/compacted').length < 2 && n < 20) {
      fake.script([{ parts: [{ kind: 'text', text: `ok${n}` }] }])
      await session.send({ text: `第${n}轮\n${'x'.repeat(300)}` })
      expect((await session.idle())?.outcome).toBe('completed')
      n += 1
    }
    const compacted = (await session.records()).filter((r) => r.type === 'session/compacted').map((r) => (r.data as { summary: string }).summary)
    expect(compacted[0]).toBe('S1')
    expect(compacted[1]).toMatch(/^此前 \d 轮已滚出上下文:\n- \[\d\d-\d\d \d\d:\d\d\] 用户: 第3轮 x+… → 助手: ok3\n/)
    expect(fake.requests.at(-1)!.messages.some((m) => text(m).includes('S1'))).toBe(false)
    expect(warnings('previous compaction left no index, the new index starts after it')).toHaveLength(1)
  })
})

describe('目录的纯函数', () => {
  const user = (over: Partial<FoldedUserMessage> = {}): FoldedUserMessage => ({ role: 'user', id: 'u', seq: 1, time: new Date(2026, 9, 17, 9, 12).getTime(), branchId: 'main', content: '登录偶发超时,查一下\n日志在下面', attachments: [], source: 'user', deleted: false, ...over })
  const assistant = (parts: FoldedAssistantMessage['parts']): FoldedAssistantMessage => ({
    role: 'assistant', id: 'r', seq: 2, time: 0, branchId: 'main', userMessageId: 'u', providerId: 'fake', modelId: 'fake-1', environmentBlocks: [],
    status: 'completed', parts, usage: null, requests: 1, error: null, rejectedReason: null, deleted: false,
  })
  const entry = (n: number): IndexEntry => ({ time: null, user: `第${n}轮`, assistant: `ok${n}`, tools: 0 })

  it('一行:本地时间 MM-DD HH:MM、用户与助手各取第一个非空行、超过 80 字截成 79 字加省略号、附件只出名字、工具次数、没有文字写(无文字)', () => {
    expect(formatTime(new Date(2026, 0, 5, 7, 3).getTime())).toBe('01-05 07:03')
    expect(firstLine('\n  \n  第一行  \n第二行')).toBe('第一行')
    expect(firstLine('字'.repeat(80))).toBe('字'.repeat(80))
    expect(firstLine('字'.repeat(81))).toBe(`${'字'.repeat(79)}…`)
    expect(Array.from(firstLine('😀'.repeat(100)))).toHaveLength(80)
    const parts: FoldedAssistantMessage['parts'] = [
      { kind: 'reasoning', requestIndex: 0, content: '想一想', truncated: false },
      { kind: 'tool', requestIndex: 0, id: 'c1', toolId: 'read', args: {}, status: 'done' },
      { kind: 'text', requestIndex: 1, content: '\n定位到连接池\n细节', truncated: false },
      { kind: 'tool', requestIndex: 1, id: 'c2', toolId: 'bash', args: {}, status: 'done' },
      { kind: 'text', requestIndex: 2, content: '改好了', truncated: false },
    ]
    const withTools = entryOf(user({ attachments: [{ path: '/w/shot.png', name: 'shot.png', mime: 'image/png', bytes: 3, sha256: 'x' }] }), [assistant(parts)])
    expect(withTools).toEqual({ time: new Date(2026, 9, 17, 9, 12).getTime(), user: '登录偶发超时,查一下 [附件 shot.png]', assistant: '定位到连接池', tools: 2 })
    expect(renderEntry(withTools)).toBe('- [10-17 09:12] 用户: 登录偶发超时,查一下 [附件 shot.png] → 助手: 定位到连接池 (工具 2 次)')
    expect(renderEntry(entryOf(user(), [assistant([{ kind: 'text', requestIndex: 0, content: '好', truncated: false }])]))).toBe('- [10-17 09:12] 用户: 登录偶发超时,查一下 → 助手: 好')
    expect(renderEntry(entryOf(undefined, []))).toBe('- 用户: (无文字) → 助手: (无文字)')
    expect(entryOf(user({ content: { ref: { hash: 'h', bytes: 70_000 } } }), [assistant([{ kind: 'text', requestIndex: 0, content: { hash: 'h2', bytes: 66_000 }, truncated: false }])])).toMatchObject({ user: '[长文本 70000 字节]', assistant: '[长文本 66000 字节]' })
  })

  it('合并:旧行在前、新行在后,超过 50 行时最旧的掉出并计入「更早的 M 轮」,行头是全部滚出的轮数', () => {
    const first = mergeIndex(EMPTY_INDEX, [1, 2, 3].map(entry))
    expect(renderIndex(first)).toBe('此前 3 轮已滚出上下文:\n- 用户: 第1轮 → 助手: ok1\n- 用户: 第2轮 → 助手: ok2\n- 用户: 第3轮 → 助手: ok3')
    const prior: HistoryIndex = { entries: Array.from({ length: 45 }, (_, i) => entry(i + 4)), earlier: 3 }
    const merged = mergeIndex(prior, Array.from({ length: 10 }, (_, i) => entry(i + 49)))
    expect(merged.entries).toHaveLength(50)
    expect(merged.earlier).toBe(8)
    expect(merged.entries[0]).toEqual(entry(9))
    expect(merged.entries.at(-1)).toEqual(entry(58))
    const lines = renderIndex(merged).split('\n')
    expect(lines).toHaveLength(52)
    expect(lines[0]).toBe('此前 58 轮已滚出上下文:')
    expect(lines[1]).toBe('- 用户: 第9轮 → 助手: ok9')
    expect(lines.at(-1)).toBe('更早的 8 轮已滚出上下文。')
    expect(mergeIndex(merged, [])).toEqual(merged)
  })

  it('摘要与目录共用一套分轮与落点:落点是最后一个滚出的轮的最后一条消息;能滚的轮数不够时两条路说同一句话', () => {
    const t = (id: string, role: 'system' | 'user' | 'assistant') => ({ id, role, content: [{ kind: 'text' as const, text: id }] })
    const { turns } = splitTurns(['1', '2', '3', '4', '5', '6'].flatMap((n) => [t(`e${n}`, 'system'), t(`u${n}`, 'user'), t(`a${n}`, 'assistant')]))
    expect(rollableCount(turns, 0.8)).toBe(2)
    const out = rollOut(turns, 2)
    expect(out.throughMessageId).toBe('a2')
    expect(out.rolled.flatMap((turn) => turn.messages.map((m) => m.id))).toEqual(['e1', 'u1', 'a1', 'e2', 'u2', 'a2'])
    expect(out.kept.map((turn) => turn.messages[1].id)).toEqual(['u3', 'u4', 'u5', 'u6'])
    expect(() => rollableCount(turns.slice(0, 4), 0.8)).toThrow('压缩失败:最近 4 轮本身就超出模型窗口的 80%,压不下去,请新开会话')
  })
})
