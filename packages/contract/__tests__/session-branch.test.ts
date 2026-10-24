import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { compactionOn, inRunOrder, messagesOnBranch, onBranchChain, steeredIntoRuns } from '../session-branch.js'
import { foldAll } from '../session-fold.js'
import type { SealedSessionRecord, SessionRecord } from '../session-records.js'

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../__fixtures__/ledger-v1')

function readLedger(name: string): SealedSessionRecord[] {
  return readFileSync(path.join(dir, `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as SealedSessionRecord)
}

function extend(records: readonly SealedSessionRecord[], more: readonly SessionRecord[]): SealedSessionRecord[] {
  const last = records[records.length - 1]
  return [...records, ...more.map((record, index) => ({ ...record, seq: last.seq + index + 1, time: last.time + index + 1 }) as SealedSessionRecord)]
}

const ids = (records: readonly SealedSessionRecord[], branchId: string): string[] => messagesOnBranch(foldAll('meta', records), branchId).map((m) => m.id)

describe('分支链(compact-branch-meta 金样)', () => {
  const records = readLedger('compact-branch-meta')

  it('根分支 main:自己的全部消息,删了的照样在(删不删由调用方筛)', () => {
    const onMain = messagesOnBranch(foldAll('meta', records), 'main')
    expect(onMain.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(onMain.map((m) => m.deleted)).toEqual([false, true])
  })

  it('b1 从 m1 分出:父分支链上到 m1 为止(含)+ b1 自己的消息;父分支 m1 之后的 m2 看不到', () => {
    expect(ids(records, 'b1')).toEqual(['m1', 'm3'])
  })

  it('没有的分支只认带这个 branchId 的消息:一条都没有', () => {
    expect(ids(records, 'ghost')).toEqual([])
  })

  it('分支的分支:沿父链一路截到各自的落点;从会话开头开的分支(落点 null)看不到父分支的任何消息', () => {
    const more = extend(records, [
      { type: 'message/user', data: { id: 'm4', branchId: 'b1', content: 'b1 第二句', attachments: [], source: 'user' } },
      { type: 'branch/created', data: { branchId: 'b2', parentBranchId: 'b1', fromMessageId: 'm3' } },
      { type: 'message/user', data: { id: 'm5', branchId: 'b2', content: 'b2 第一句', attachments: [], source: 'user' } },
      { type: 'branch/created', data: { branchId: 'fresh', parentBranchId: 'main', fromMessageId: null } },
      { type: 'message/user', data: { id: 'm6', branchId: 'fresh', content: '从头另起', attachments: [], source: 'user' } },
    ])
    expect(ids(more, 'b2')).toEqual(['m1', 'm3', 'm5'])
    expect(ids(more, 'b1')).toEqual(['m1', 'm3', 'm4'])
    expect(ids(more, 'fresh')).toEqual(['m6'])
    expect(ids(more, 'main')).toEqual(['m1', 'm2'])
  })

  it('onBranchChain 判的是「branchId + seq」:通知这类不进 messages 的条目也按同一条链挑', () => {
    const fold = foldAll('meta', records)
    const onB1 = onBranchChain(fold, 'b1')
    expect(onB1({ branchId: 'main', seq: 6 })).toBe(true)
    expect(onB1({ branchId: 'main', seq: 7 })).toBe(false)
    expect(onB1({ branchId: 'b1', seq: 99 })).toBe(true)
    expect(onBranchChain(fold, 'main')({ branchId: 'b1', seq: 9 })).toBe(false)
  })
})

describe('压缩落点(compactionOn):这条分支上落点最靠后的那一次', () => {
  const records = readLedger('compact-branch-meta')

  it('落点在这条分支的可见消息里才算;根分支与从落点之后分出的分支都认这一次', () => {
    const fold = foldAll('meta', records)
    const visible = (branchId: string) => messagesOnBranch(fold, branchId).filter((m) => !m.deleted)
    expect(compactionOn(visible('main'), fold)).toMatchObject({ throughMessageId: 'm1', seq: 10, time: 3009 })
    expect(compactionOn(visible('b1'), fold)).toMatchObject({ throughMessageId: 'm1' })
    expect(compactionOn(visible('ghost'), fold)).toBeNull()
  })

  it('几次压缩取落点最靠后的那一次,与记录先后无关;落点不在这条分支上的不算', () => {
    const more = extend(records, [
      { type: 'message/user', data: { id: 'm4', branchId: 'b1', content: 'b1 第二句', attachments: [], source: 'user' } },
      { type: 'session/compacted', data: { throughMessageId: 'm4', summary: 'b1 的摘要', by: 'ext:compaction' } },
      { type: 'session/compacted', data: { throughMessageId: 'm3', summary: '晚记但落点靠前', by: 'ext:compaction' } },
    ])
    const fold = foldAll('meta', more)
    const visible = (branchId: string) => messagesOnBranch(fold, branchId).filter((m) => !m.deleted)
    expect(compactionOn(visible('b1'), fold)?.summary).toBe('b1 的摘要')
    expect(compactionOn(visible('main'), fold)?.summary).toBe('前文摘要')
  })
})

describe('一轮里的摆放(inRunOrder):排队的话摆在为它起的那一轮之前', () => {
  it('origin-queue-notice 金样:m2 排给 r2,摆在 r2 之前、at 是 r2 的 seq;其余按账本次序、at 是自己的 seq', () => {
    const placed = inRunOrder(foldAll('relay', readLedger('origin-queue-notice')).messages)
    expect(placed.map((p) => [p.message.id, p.at])).toEqual([['m1', 3], ['r1', 4], ['m2', 10], ['r2', 10]])
  })

  it('预铸的那一轮没起、这句话由别的一轮答了:摆在答它的那一轮之前;那一轮还没起就不摆', () => {
    const records = readLedger('origin-queue-notice').filter((r) => r.seq <= 9)
    const answered = extend(records, [
      { type: 'run/start', data: { runId: 'r9', branchId: 'main', userMessageId: 'm2', origin: { sessionId: 'relay', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } } },
    ])
    expect(inRunOrder(foldAll('relay', answered).messages).map((p) => p.message.id)).toEqual(['m1', 'r1', 'm2', 'r9'])
    expect(inRunOrder(foldAll('relay', records).messages).map((p) => p.message.id)).toEqual(['m1', 'r1'])
  })
})

describe('插话摆进哪一轮(steeredIntoRuns):记了 steeredInto、那一轮在列表里、它自己不是哪一轮的开场白', () => {
  const placed = (messages: Parameters<typeof steeredIntoRuns>[0]) => Object.fromEntries([...steeredIntoRuns(messages)].map(([runId, steered]) => [runId, steered.map((m) => m.id)]))

  it('steering 金样:r1 里摆 m2,r2 里摆 m4、m5(按账本次序);中止前没等到下一次请求的 m6 不摆', () => {
    expect(placed(foldAll('steer', readLedger('steering')).messages)).toEqual({ r1: ['m2'], r2: ['m4', 'm5'] })
  })

  it('那一轮不在列表里(删了)就不摆;从插话重试出来的分支上它是新一轮的开场白,也不摆进原来那一轮', () => {
    const records = readLedger('steering')
    const deleted = foldAll('steer', extend(records, [{ type: 'message/deleted', data: { messageId: 'r1' } }]))
    expect(placed(deleted.messages.filter((m) => !m.deleted))).toEqual({ r2: ['m4', 'm5'] })
    const retried = foldAll('steer', extend(records, [
      { type: 'branch/created', data: { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm2' } },
      { type: 'run/start', data: { runId: 'r9', branchId: 'b1', userMessageId: 'm2', origin: { sessionId: 'steer', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } } },
    ]))
    expect(placed(messagesOnBranch(retried, 'b1'))).toEqual({})
    expect(placed(messagesOnBranch(retried, 'main'))).toEqual({ r1: ['m2'], r2: ['m4', 'm5'] })
  })
})
