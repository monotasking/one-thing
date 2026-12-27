import { promises as fs, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { branchTimeline, entryKey, numberedTimeline, type TimelineEntry } from '@onething/contract/session-branch'
import type { FoldedAssistantMessage, FoldedSession, FoldedUserMessage } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { formatLocalTime, turnsOf } from '@onething/contract/session-turns'
import { defineExtension } from '@onething/backend-next/extension'
import { createStderrLogger } from '@onething/backend-next/logging'
import { assembleBackend, type Backend } from '../../../backend.js'
import type { Session } from '../../../session/session.js'
import { buildWorld, turnWithSteering, type World } from '../../../session/__tests__/session-world.js'
import { fakeProviderExtension, type FakeProviderExports } from '../../fake-provider/fake-provider-extension.js'
import { historyCompactExtension } from '../history-compact-extension.js'
import { INDEX_LEDGER_NOTE, LEGACY_INDEX_LEDGER_NOTE, buildIndex, entryOf, isIndexText, renderEntry, renderIndex } from '../history-compact-index.js'
import { DEFAULT_STRATEGY, HISTORY_COMPACT_SETTINGS_VERSION, indexLines, migrateHistoryCompactSettings, type HistoryCompactSettings } from '../history-compact-settings.js'
import { rollOut, rollableCount, splitTurns } from '../history-compact-turns.js'

const SUMMARY_SYSTEM = readFileSync(new URL('../history-compact-summary-system.md', import.meta.url), 'utf8').trimEnd()

const SCENARIO_TIMEOUT_MS = 20_000
const WINDOW_TOKENS = 8_000
const HIGH_LINE = 0.57
const LOW_LINE = 0.47
const HIGH_PERCENT = `${Math.round(HIGH_LINE * 100)}%`

let purposes: string[]
const purposeProbe = defineExtension({
  manifest: { id: 'purpose-probe', name: '请求用途探针', version: '0.0.0', description: '测试用:记下每次请求的 purpose。' },
  activate(api) { api.stages.observe('request.after', (request) => { purposes.push(request.purpose) }) },
})

const ask = (n: number): string => (n === 1 ? `第1轮 ${'y'.repeat(120)}\n${'x'.repeat(320)}` : `第${n}轮\n${'x'.repeat(320)}`)
const text = (m: { content: readonly { kind: string; text?: string }[] } | undefined): string => m?.content.map((p) => (p.kind === 'text' ? p.text ?? '' : '')).join('') ?? ''
const auxPurposes = (): string[] => purposes.filter((p) => p !== 'turn')
const summaries = async (session: Session): Promise<string[]> => (await session.records()).filter((r) => r.type === 'session/compacted').map((r) => (r.data as { summary: string }).summary)
const ownRecords = async (session: Session): Promise<string[]> => (await session.records()).flatMap((r) => (r.type.startsWith('ext/history-compact/') ? [r.type] : []))

const numberOfIn = (fold: FoldedSession): ((key: string) => number) => {
  const numbers = new Map(numberedTimeline(fold, ROOT_BRANCH_ID).map(({ entry, number }) => [entryKey(entry), number]))
  return (key) => numbers.get(key) ?? 0
}

describe('目录压缩:project 会话的历史越线时由程序写目录,不请模型', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let world: World
  beforeEach(async () => {
    purposes = []
    world = await buildWorld({ extensions: [historyCompactExtension, purposeProbe] })
    await world.settings.patch('history-compact', { threshold: HIGH_LINE, target: LOW_LINE })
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

  it('越过高线一次滚到低线以下、至少留 4 轮;一轮一行、行数 = 滚出的轮数、行末是那一轮用户消息的 id;session/compacted 一条、账本里没有 ext/history-compact/index;零辅助请求;之后几轮请求的前缀字节不变', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await chat(session, 1, 8)
    expect(await summaries(session)).toEqual([])

    await chat(session, 9, 9)
    const [summary, ...more] = await summaries(session)
    expect(more).toEqual([])
    const fold = session.fold()
    const asks = fold.messages.filter((m) => m.role === 'user')
    const times = asks.map((m) => formatLocalTime(m.time))
    expect(summary.split('\n')).toEqual([
      '此前 4 轮已滚出上下文。',
      INDEX_LEDGER_NOTE,
      `- [${times[0]}] 用户: 第1轮 ${'y'.repeat(75)}… → 助手: ok1 第 1 条`,
      `- [${times[1]}] 用户: 第2轮 → 助手: ok2 第 3 条`,
      `- [${times[2]}] 用户: 第3轮 → 助手: ok3 (工具 1 次) 第 5 条`,
      `- [${times[3]}] 用户: 第4轮 → 助手: ok4 第 8 条`,
    ])
    expect(new Set(times.slice(0, 4)).size).toBe(4)
    const compacted = (await session.records()).filter((r) => r.type === 'session/compacted').map((r) => r.data)
    const turn4 = fold.messages.filter((m) => m.role === 'assistant')[3]
    expect(compacted).toEqual([{ throughMessageId: turn4.id, summary, by: 'ext:history-compact' }])
    expect(await ownRecords(session)).toEqual([])

    const afterCompact = world.fake.requests.at(-1)!
    const users = afterCompact.messages.filter((m) => m.role === 'user').map(text)
    expect(users[0]).toBe(summary)
    expect(users.slice(1).map((u) => u.split('\n')[0])).toEqual(['第5轮', '第6轮', '第7轮', '第8轮', '第9轮'])
    const usage = (await session.records()).filter((r) => r.type === 'request/response').at(-1)?.data as { usage: { inputTokens: number } }
    expect(usage.usage.inputTokens).toBeLessThanOrEqual(WINDOW_TOKENS * LOW_LINE)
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

  it('插话归它插进的那一轮(按分支时间线分轮):目录里那一轮只有一行(起头那句的 id),插的话不单成一行、不多计一轮', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const turn = await turnWithSteering(world, session)
    await chat(session, 2, 9)
    const [summary, ...more] = await summaries(session)
    expect(more).toEqual([])
    const lines = summary.split('\n')
    expect(lines[0]).toBe(`此前 ${lines.length - 2} 轮已滚出上下文。`)
    expect(lines[2]).toMatch(new RegExp(`^- \\[[^\\]]+\\] 用户: 开始 → 助手: 先做第一步 \\(工具 1 次\\) 第 \\d+ 条$`))
    expect(lines.slice(3).map((line) => /用户: (第\d+轮)/.exec(line)?.[1])).toEqual(Array.from({ length: lines.length - 3 }, (_, i) => `第${i + 2}轮`))
    expect(summary).not.toContain('补充一句')
    expect(summary).not.toContain(turn.steerId)
  })

  it('目录只取这一轮所在分支上的轮:早先从第 2 轮开出去的分支里聊的两轮不进根分支的目录、不计进总数', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    await chat(session, 1, 2)
    const { branchId } = await session.branch({ fromMessageId: session.fold().messages.at(-1)!.id })
    for (const n of [1, 2]) {
      world.fake.script([{ parts: [{ kind: 'text', text: `分支答${n}` }] }])
      world.clock.advance(60_000)
      await session.send({ text: `分支第${n}轮\n${'x'.repeat(300)}`, source: 'job:1', branchId })
      expect((await session.idle())?.outcome).toBe('completed')
    }
    await chat(session, 3, 9)
    const [summary, ...more] = await summaries(session)
    expect(more).toEqual([])
    const lines = summary.split('\n')
    expect(lines[0]).toBe('此前 4 轮已滚出上下文。')
    expect(lines.slice(2).map((line) => line.split(' 用户: ')[1]?.split(' → ')[0])).toEqual([`第1轮 ${'y'.repeat(75)}…`, '第2轮', '第3轮', '第4轮'])
    expect(summary).not.toContain('分支')
  })

  it('再次越线:目录只增 —— 上一次的行原样保留、这次滚出的轮追加在后面、行头计数累加;两次都从折账重算、零辅助请求、账本里没有 ext/history-compact/index', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    let n = 1
    while ((await summaries(session)).length < 2 && n <= 20) {
      await chat(session, n, n)
      n += 1
    }
    const all = await summaries(session)
    expect(all).toHaveLength(2)
    const lines = all.map((s) => s.split('\n'))
    const [first, second] = lines.map((l) => l.length - 2)
    expect(first).toBeGreaterThanOrEqual(4)
    expect(second).toBeGreaterThan(first)
    expect(lines.map((l) => l.slice(0, 2))).toEqual([[`此前 ${first} 轮已滚出上下文。`, INDEX_LEDGER_NOTE], [`此前 ${second} 轮已滚出上下文。`, INDEX_LEDGER_NOTE]])
    expect(lines[1].slice(2, 2 + first)).toEqual(lines[0].slice(2))
    expect(lines[1].slice(2).map((l) => /用户: (第\d+轮)/.exec(l)?.[1])).toEqual(Array.from({ length: second }, (_, i) => `第${i + 1}轮`))
    const turns = turnsOf(branchTimeline(session.fold(), ROOT_BRANCH_ID))
    const numberOf = numberOfIn(session.fold())
    expect(all).toEqual([renderIndex(buildIndex(turns, first, null, numberOf)), renderIndex(buildIndex(turns, second, null, numberOf))])
    expect(await ownRecords(session)).toEqual([])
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

  it('滚到只剩最近 4 轮仍不低于高线:这一轮失败、错误说明是压缩失败、主模型零请求,不落 session/compacted、扩展也不落任何记录', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    expect(await bigLastTurn(session, 3_000)).toEqual({ outcome: 'failed', sentForLast: 0 })
    expect((await session.records()).filter((r) => r.type === 'run/end').at(-1)?.data).toMatchObject({
      outcome: 'failed',
      error: { name: 'StageTransformError', message: expect.stringMatching(new RegExp(`history-compact.*压缩失败:滚到只剩最近 4 轮,加上目录仍超出模型窗口的 ${HIGH_PERCENT},请新开会话$`)) },
    })
    expect(await summaries(session)).toEqual([])
    expect(await ownRecords(session)).toEqual([])
    expect(auxPurposes()).toEqual([])
  })

  it('滚到只剩最近 4 轮时在低线之上、高线之下:照常发,目录照记 —— 低线是目标不是要求', async () => {
    const session = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    expect(await bigLastTurn(session, 1_800)).toEqual({ outcome: 'completed', sentForLast: 1 })
    const [summary, ...more] = await summaries(session)
    expect(more).toEqual([])
    expect(summary.split('\n')).toHaveLength(4)
    expect(summary).toMatch(/^此前 2 轮已滚出上下文。\n.+\n- \[[^\]]+\] 用户: 第1轮 → 助手: ok1 第 1 条\n- \[[^\]]+\] 用户: 第2轮 → 助手: ok2 第 3 条$/)
    expect(await ownRecords(session)).toEqual([])
    const sent = world.fake.requests.at(-1)!
    expect(sent.messages.filter((m) => m.role === 'user').map((m) => text(m).split('\n')[0])).toEqual(['此前 2 轮已滚出上下文。', '第3轮', '第4轮', '第5轮', '第6轮'])
    const usage = (await session.records()).filter((r) => r.type === 'request/response').at(-1)?.data as { usage: { inputTokens: number } }
    expect(usage.usage.inputTokens).toBeGreaterThan(WINDOW_TOKENS * LOW_LINE)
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
    expect((await session.records()).filter((r) => r.type === 'run/end').at(-1)?.data).toMatchObject({ error: { message: expect.stringMatching(new RegExp(`压缩失败:最近 \\d 轮本身就超出模型窗口的 ${HIGH_PERCENT}`)) } })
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
    expect(await summaries(coding)).toEqual(['[此前对话的摘要]\nS1'])
    expect(await ownRecords(coding)).toEqual([])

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

  it('策略随设置当场生效;上一次压缩是摘要(中途把 project 从摘要改成目录):摘要在目录里写成一行「此前 N 轮的摘要」、它摘掉的轮计进总数,之后的轮一轮一行;上一份摘要不再进请求;再压一次那一行原样留着', async () => {
    await assemble()
    await backend.settings.patch('history-compact', { threshold: HIGH_LINE, target: LOW_LINE, strategy: { ...DEFAULT_STRATEGY, project: 'summary' } })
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
    const compactions = async (): Promise<string[]> => (await session.records()).filter((r) => r.type === 'session/compacted').map((r) => (r.data as { summary: string }).summary)
    let n = 7
    for (const wanted of [2, 3]) {
      while ((await compactions()).length < wanted && n < 40) {
        fake.script([{ parts: [{ kind: 'text', text: `ok${n}` }] }])
        await session.send({ text: `第${n}轮\n${'x'.repeat(300)}` })
        expect((await session.idle())?.outcome).toBe('completed')
        n += 1
      }
    }
    const compacted = await compactions()
    expect(compacted).toHaveLength(3)
    expect(compacted[0]).toBe('[此前对话的摘要]\nS1')
    const [second, third] = [compacted[1].split('\n'), compacted[2].split('\n')]
    const rows = second.length - 3
    expect(second[0]).toBe(`此前 ${2 + rows} 轮已滚出上下文。`)
    expect(second[2]).toBe('- [此前 2 轮的摘要]')
    expect(second[3]).toMatch(/^- \[\d\d-\d\d \d\d:\d\d\] 用户: 第3轮 x+… → 助手: ok3 第 \d+ 条$/)
    expect(third[2]).toBe('- [此前 2 轮的摘要]')
    expect(third.slice(2, second.length)).toEqual(second.slice(2))
    expect(third.length).toBeGreaterThan(second.length)
    expect(fake.requests.at(-1)!.messages.some((m) => text(m).includes('S1'))).toBe(false)
    expect(await ownRecords(session)).toEqual([])
  })
})

describe('目录的纯函数', () => {
  const user = (over: Partial<FoldedUserMessage> = {}): FoldedUserMessage => ({ role: 'user', id: 'u', seq: 1, time: new Date(2026, 9, 17, 9, 12).getTime(), branchId: 'main', content: '登录偶发超时,查一下\n日志在下面', attachments: [], source: 'user', origin: { sessionId: 's', messageId: 'u' }, deleted: false, ...over })
  const assistant = (parts: FoldedAssistantMessage['parts']): FoldedAssistantMessage => ({
    role: 'assistant', id: 'r', seq: 2, time: 0, branchId: 'main', userMessageId: 'u', origin: { sessionId: 's', messageId: 'u' }, providerId: 'fake', modelId: 'fake-1', environmentBlocks: [],
    status: 'completed', parts, usage: null, requests: 1, readThrough: [], error: null, rejectedReason: null, deleted: false,
  })
  const said = (message: FoldedUserMessage): TimelineEntry => ({ kind: 'user', message, at: message.seq })
  const step = (message: FoldedAssistantMessage): TimelineEntry => ({ kind: 'step', message, requestIndex: 0, parts: message.parts, at: message.seq })
  const turnOf = (u: FoldedUserMessage | null, assistants: readonly FoldedAssistantMessage[]) => turnsOf([...(u === null ? [] : [said(u)]), ...assistants.map(step)])[0]
  const numbered = (count: number) => turnsOf(Array.from({ length: count }, (_, i) => [
    said(user({ id: `u${i + 1}`, seq: 2 * i + 1, content: `第${i + 1}轮` })),
    step({ ...assistant([{ kind: 'text', requestIndex: 0, content: `ok${i + 1}`, truncated: false }]), id: `r${i + 1}`, seq: 2 * i + 2, userMessageId: `u${i + 1}` }),
  ]).flat())
  const row = (n: number): string => `- [10-17 09:12] 用户: 第${n}轮 → 助手: ok${n} 第 ${2 * n - 1} 条`
  const byTurn = (key: string): number => Number(key.slice(1)) * 2 - 1
  const seven = (): number => 7

  it('一行:本地时间 MM-DD HH:MM、用户与助手各取第一个非空行、超过 80 字截成 79 字加省略号、附件只出名字、工具次数、行末 #<那一轮用户消息的 id>、没有文字写(无文字)', () => {
    const parts: FoldedAssistantMessage['parts'] = [
      { kind: 'reasoning', requestIndex: 0, content: '想一想', truncated: false },
      { kind: 'tool', requestIndex: 0, id: 'c1', toolId: 'read', args: {}, startedAt: 0, status: 'done' },
      { kind: 'text', requestIndex: 1, content: '\n定位到连接池\n细节', truncated: false },
      { kind: 'tool', requestIndex: 1, id: 'c2', toolId: 'bash', args: {}, startedAt: 0, status: 'done' },
      { kind: 'text', requestIndex: 2, content: '改好了', truncated: false },
    ]
    const withTools = entryOf(turnOf(user({ attachments: [{ path: '/w/shot.png', name: 'shot.png', mime: 'image/png', bytes: 3, sha256: 'x' }] }), [assistant(parts)]), seven)
    expect(withTools).toEqual({ time: new Date(2026, 9, 17, 9, 12).getTime(), user: '登录偶发超时,查一下 [附件 shot.png]', assistant: '定位到连接池', tools: 2, entry: 7 })
    expect(renderEntry(withTools)).toBe('- [10-17 09:12] 用户: 登录偶发超时,查一下 [附件 shot.png] → 助手: 定位到连接池 (工具 2 次) 第 7 条')
    expect(renderEntry(entryOf(turnOf(user(), [assistant([{ kind: 'text', requestIndex: 0, content: '好', truncated: false }])]), seven))).toBe('- [10-17 09:12] 用户: 登录偶发超时,查一下 → 助手: 好 第 7 条')
    expect(renderEntry(entryOf(turnOf(null, [assistant([])]), seven))).toBe('- 用户: (无文字) → 助手: (无文字) 第 7 条')
    expect(entryOf(turnOf(user({ content: '字'.repeat(81) }), [assistant([{ kind: 'text', requestIndex: 0, content: '😀'.repeat(100), truncated: false }])]), seven)).toMatchObject({ user: `${'字'.repeat(79)}…`, assistant: `${'😀'.repeat(79)}…` })
    expect(entryOf(turnOf(user({ content: { ref: { hash: 'h', bytes: 70_000 } } }), [assistant([{ kind: 'text', requestIndex: 0, content: { hash: 'h2', bytes: 66_000 }, truncated: false }])]), seven)).toMatchObject({
      user: '[长文本 70000 字节,存在 blob 里,这里读不到]',
      assistant: '[长文本 66000 字节,存在 blob 里,这里读不到]',
    })
  })

  it('目录从折账重算:头两行是总数与「仍在账本里、可按消息 id 读」(不提工具名);超过 50 行时最旧的不列、计入「更早的 M 轮」;同样的折账同样的字节;只有落点之前(含)的轮', () => {
    const turns = numbered(58)
    expect(renderIndex(buildIndex(turns, 3, null, byTurn))).toBe(['此前 3 轮已滚出上下文。', INDEX_LEDGER_NOTE, row(1), row(2), row(3)].join('\n'))
    expect(INDEX_LEDGER_NOTE).not.toMatch(/history_|thread_/)
    const full = buildIndex(turns, 58, null, byTurn)
    expect(full.items).toHaveLength(50)
    expect(full.earlier).toBe(8)
    const lines = renderIndex(full).split('\n')
    expect(lines).toHaveLength(53)
    expect(lines[0]).toBe('此前 58 轮已滚出上下文。')
    expect(lines[2]).toBe(row(9))
    expect(lines.at(-2)).toBe(row(58))
    expect(lines.at(-1)).toBe('更早的 8 轮没有列出。')
    expect(renderIndex(buildIndex(turns, 58, null, byTurn))).toBe(renderIndex(full))
    expect(renderIndex(buildIndex(turns, 40, null, byTurn)).split('\n').slice(2)).toEqual(Array.from({ length: 40 }, (_, i) => row(i + 1)))
  })

  it('此前有过模型写的摘要:它摘掉的轮写成一行「此前 N 轮的摘要」、计进总数,之后的轮一轮一行;超过 50 行时摘要那一行先掉,它的 N 轮计入更早的', () => {
    const turns = numbered(60)
    expect(renderIndex(buildIndex(turns, 5, { turns: 2 }, byTurn)).split('\n')).toEqual(['此前 5 轮已滚出上下文。', INDEX_LEDGER_NOTE, '- [此前 2 轮的摘要]', row(3), row(4), row(5)])
    const long = buildIndex(turns, 60, { turns: 10 }, byTurn)
    expect(long).toMatchObject({ total: 60, earlier: 10 })
    expect(long.items).toHaveLength(50)
    expect(renderIndex(long).split('\n')[2]).toBe(row(11))
  })

  it('isIndexText 认得出目录(头两行),认不出模型写的摘要与存在 blob 里的', () => {
    expect(isIndexText(renderIndex(buildIndex(numbered(3), 3, null, byTurn)))).toBe(true)
    expect(isIndexText(renderIndex(buildIndex(numbered(3), 3, { turns: 1 }, byTurn)))).toBe(true)
    expect(isIndexText(`此前 3 轮已滚出上下文。\n${LEGACY_INDEX_LEDGER_NOTE}\n- 用户: 第1轮 → 助手: ok1 #u1`)).toBe(true)
    expect(isIndexText('S1')).toBe(false)
    expect(isIndexText('此前 3 轮已滚出上下文:\n- 用户: 第1轮 → 助手: ok1')).toBe(false)
    expect(isIndexText({ ref: { hash: 'h', bytes: 70_000 } })).toBe(false)
  })

  it('摘要与目录共用一套分轮与落点:落点是最后一个滚出的轮的最后一条消息;能滚的轮数不够时两条路说同一句话', () => {
    const t = (id: string, role: 'system' | 'user' | 'assistant') => ({ id, role, content: [{ kind: 'text' as const, text: id }] })
    const { turns } = splitTurns(['1', '2', '3', '4', '5', '6'].flatMap((n) => [t(`e${n}`, 'system'), t(`u${n}`, 'user'), t(`a${n}`, 'assistant')]), new Set(['1', '2', '3', '4', '5', '6'].flatMap((n) => [`u${n}`, `a${n}`])))
    expect(rollableCount(turns, 0.8)).toBe(2)
    const out = rollOut(turns, 2)
    expect(out.throughMessageId).toBe('a2')
    expect(out.rolled.flatMap((turn) => turn.messages.map((m) => m.id))).toEqual(['e1', 'u1', 'a1', 'e2', 'u2', 'a2'])
    expect(out.kept.map((turn) => turn.messages[1].id)).toEqual(['u3', 'u4', 'u5', 'u6'])
    expect(() => rollableCount(turns.slice(0, 4), 0.8)).toThrow('压缩失败:最近 4 轮本身就超出模型窗口的 80%,压不下去,请新开会话')
  })
})
