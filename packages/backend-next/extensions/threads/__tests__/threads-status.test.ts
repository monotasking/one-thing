import { describe, expect, it } from 'vitest'
import type { SessionStatus } from '@onething/contract/session'
import { emptyFold, foldAll } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ThreadRow } from '@onething/contract/threads'
import { MISSING_ORDINAL, durationBucket, firstSentence, ordinalOf, renderBoard, shortName, threadLabel, threadLine } from '../threads-board.js'
import { factsOf, judgeThread, threadRowOf, type ThreadDeclaration, type ThreadFacts } from '../threads-status.js'

const idleStatus: SessionStatus = { running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'completed' }
const facts = (patch: Partial<ThreadFacts> = {}): ThreadFacts => ({ status: idleStatus, declaration: null, lastUserSeq: 5, lastRunError: null, ...patch })
const declared = (patch: Partial<ThreadDeclaration>): ThreadDeclaration => ({ state: 'blocked', reason: '要你定用哪个库', by: 'agent', seq: 9, time: 1_000, ...patch })

describe('线程状态判定(纯函数)', () => {
  it('状态表六行各一例', () => {
    expect(judgeThread(facts({ status: { running: true, runningBranches: ['main'], pendingPermissions: 0, lastRunOutcome: null } }))).toEqual({ status: 'running', since: null })
    expect(judgeThread(facts({ status: { running: true, runningBranches: ['main'], pendingPermissions: 1, lastRunOutcome: null } }))).toEqual({ status: 'waiting-approval', since: null })
    expect(judgeThread(facts({ declaration: declared({}) }))).toEqual({ status: 'blocked', reason: '要你定用哪个库', since: 1_000 })
    expect(judgeThread(facts({ declaration: declared({ state: 'completed', reason: undefined, summary: '拆成三个文件。测试都过了。' }) }))).toEqual({ status: 'completed', summary: '拆成三个文件。测试都过了。', since: 1_000 })
    expect(judgeThread(facts({ status: { running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'failed' }, lastRunError: '连不上服务商' }))).toEqual({ status: 'failed', reason: '连不上服务商', since: null })
    expect(judgeThread(facts())).toEqual({ status: 'idle', since: null })
  })

  it('判定顺序:待答的卡 > 在跑 > 声明 > failed > idle;在跑且有旧的 blocked 声明 → running', () => {
    expect(judgeThread(facts({ status: { running: true, runningBranches: ['main'], pendingPermissions: 0, lastRunOutcome: null }, declaration: declared({}) })).status).toBe('running')
    expect(judgeThread(facts({ status: { running: true, runningBranches: ['main'], pendingPermissions: 2, lastRunOutcome: null }, declaration: declared({}) })).status).toBe('waiting-approval')
    expect(judgeThread(facts({ status: { running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'failed' }, declaration: declared({}) })).status).toBe('blocked')
    expect(judgeThread(facts({ status: { running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'aborted' } })).status).toBe('idle')
  })

  it('最近一条用户消息之后的声明才算:线程又收到一句话,之前的 blocked / completed 作废;reopened 让之前的声明作废', () => {
    expect(judgeThread(facts({ declaration: declared({ seq: 4 }), lastUserSeq: 5 })).status).toBe('idle')
    expect(judgeThread(facts({ declaration: declared({ state: 'completed', seq: 4 }), lastUserSeq: 5 })).status).toBe('idle')
    expect(judgeThread(facts({ declaration: declared({ seq: 6 }), lastUserSeq: 5 })).status).toBe('blocked')
    expect(judgeThread(facts({ declaration: declared({ seq: 6 }), lastUserSeq: null })).status).toBe('blocked')
    expect(judgeThread(facts({ declaration: declared({ state: 'reopened', reason: undefined, by: 'user', seq: 7 }) })).status).toBe('idle')
    expect(judgeThread(facts({ status: { running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'failed' }, declaration: declared({ state: 'reopened', reason: undefined, by: 'user' }), lastRunError: 'x' })).status).toBe('failed')
  })

  it('factsOf 从折账里取:最近一条合法的 ext/threads/status、最近一条没删的用户消息的 seq、最近一轮的错误', () => {
    const sealed = (seq: number, record: Omit<SealedSessionRecord, 'seq' | 'time'>): SealedSessionRecord => ({ ...record, seq, time: seq * 100 } as SealedSessionRecord)
    const records: SealedSessionRecord[] = [
      sealed(1, { type: 'session/created', data: { kind: 'coding', workdir: '/w', parentSessionId: 'p', ordinal: 1 } }),
      sealed(2, { type: 'message/user', data: { id: 'u1', branchId: 'main', content: '做吧', attachments: [], source: 'ext:threads' } }),
      sealed(3, { type: 'run/start', data: { runId: 'r1', branchId: 'main', userMessageId: 'u1', providerId: 'fake', modelId: 'fake-1', environmentHash: 'h', environment: { blocks: [] } } }),
      sealed(4, { type: 'ext/threads/status', data: { state: 'blocked', reason: '旧的', by: 'agent' } }),
      sealed(5, { type: 'ext/threads/status', data: { state: 'nonsense' } }),
      sealed(6, { type: 'run/end', data: { runId: 'r1', outcome: 'failed', error: { name: 'NetworkError', message: '断了' } } }),
    ]
    const status: SessionStatus = { running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: 'failed' }
    expect(factsOf(foldAll('t', records), status)).toEqual({
      status,
      declaration: { state: 'blocked', reason: '旧的', by: 'agent', seq: 4, time: 400 },
      lastUserSeq: 2,
      lastRunError: '断了',
    })
    expect(factsOf(emptyFold('t'), idleStatus)).toEqual({ status: idleStatus, declaration: null, lastUserSeq: null, lastRunError: null })
  })
})

describe('看板文字(纯函数)', () => {
  const row = (patch: Partial<ThreadRow>): ThreadRow => ({ id: `t${patch.ordinal ?? 1}`, ordinal: 1, title: '修登录', status: 'idle', since: null, lastRunOutcome: null, ...patch })

  it('缺序号只有一种兜底:看板行的 ordinal、标签与短号都落在同一个 MISSING_ORDINAL 上(T0),有序号照用', () => {
    const row = threadRowOf('t', emptyFold('t'), idleStatus)
    expect(row.ordinal).toBe(MISSING_ORDINAL)
    expect([shortName(ordinalOf(undefined)), shortName(ordinalOf(null)), threadLabel(row), shortName(ordinalOf(3))]).toEqual(['T0', 'T0', 'T0', 'T3'])
  })

  it('摘要第一句与原因按码点截:emoji 不被劈成半个', () => {
    expect(Array.from(firstSentence('😀'.repeat(100)))).toHaveLength(80)
    expect(firstSentence('😀'.repeat(100)).endsWith('😀…')).toBe(true)
  })

  it('时长按桶:<5 分钟、5 的倍数分钟、N 小时;同一桶内字节相同', () => {
    expect([0, 4 * 60_000 + 59_999, 5 * 60_000, 14 * 60_000, 15 * 60_000, 59 * 60_000, 60 * 60_000, 179 * 60_000, -5].map(durationBucket))
      .toEqual(['< 5 min', '< 5 min', '5 min', '10 min', '15 min', '55 min', '1 h', '2 h', '< 5 min'])
  })

  it('一行一个线程:短号、标题、状态,blocked 带时长与原因,completed 带时长与摘要第一句,running 不带时长', () => {
    const now = 1_000_000
    expect(threadLine(row({ status: 'blocked', reason: '要你决定\n用 redis 还是内存', since: now - 15 * 60_000 }), now)).toBe('T1 修登录 — blocked 15 min: 要你决定 用 redis 还是内存')
    expect(threadLine(row({ ordinal: 2, title: '重命名模块', status: 'completed', summary: '拆成三个文件。测试都过了。', since: now - 2 * 3_600_000 }), now)).toBe('T2 重命名模块 — completed 2 h (summary: 拆成三个文件。)')
    expect(threadLine(row({ ordinal: 5, title: null, status: 'running' }), now)).toBe('T5 — running')
    expect(firstSentence('Done. Tests pass.')).toBe('Done.')
    expect(firstSentence('没有句号的一整段'.repeat(20))).toHaveLength(80)
  })

  it('未完成的全列(按短号),completed 只留最近 3 条(按声明时刻)排在后面;没有线程答 null;同样的输入同样的字节', () => {
    const now = 10_000_000
    const rows = [
      row({ ordinal: 1, title: 'a', status: 'completed', summary: '一。', since: now - 50 * 60_000 }),
      row({ ordinal: 2, title: 'b', status: 'running' }),
      row({ ordinal: 3, title: 'c', status: 'completed', summary: '三。', since: now - 40 * 60_000 }),
      row({ ordinal: 4, title: 'd', status: 'completed', summary: '四。', since: now - 30 * 60_000 }),
      row({ ordinal: 5, title: 'e', status: 'completed', summary: '五。', since: now - 45 * 60_000 }),
      row({ ordinal: 6, title: 'f', status: 'failed', reason: '断了' }),
    ]
    const expected = 'T2 b — running\nT6 f — failed: 断了\nT3 c — completed 40 min (summary: 三。)\nT4 d — completed 30 min (summary: 四。)\nT5 e — completed 45 min (summary: 五。)'
    expect(renderBoard(rows, now)).toBe(expected)
    expect(renderBoard([...rows].reverse(), now + 60_000)).toBe(expected)
    expect(renderBoard([], now)).toBeNull()
  })
})
