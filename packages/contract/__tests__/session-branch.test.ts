import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { branchTimeline, compactionOn, entryKey, numberedTimeline, messagesOnBranch, onBranchChain, throughIndex, type TimelineEntry } from '../session-branch.js'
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

  it('#0 的编号:按分支时间线数,删掉的消息照样占号并标出来;branchTimeline 不含删掉的', () => {
    const fold = foldAll('meta', records)
    const numbered = numberedTimeline(fold, 'main')
    expect(numbered.map(({ number, deleted }) => [number, deleted])).toEqual(numbered.map((_, i) => [i + 1, numbered[i].deleted]))
    const deleted = numbered.filter((entry) => entry.deleted).map(({ entry }) => entryKey(entry))
    expect(deleted).toContain('m2')
    expect(branchTimeline(fold, 'main').map(entryKey)).not.toContain('m2')
    expect(numbered.filter((entry) => !entry.deleted).map(({ entry }) => entryKey(entry))).toEqual(branchTimeline(fold, 'main').map(entryKey))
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
    expect(compactionOn(branchTimeline(fold, 'main'), fold)).toMatchObject({ throughMessageId: 'm1', seq: 10, time: 3009 })
    expect(compactionOn(branchTimeline(fold, 'b1'), fold)).toMatchObject({ throughMessageId: 'm1' })
    expect(compactionOn(branchTimeline(fold, 'ghost'), fold)).toBeNull()
  })

  it('几次压缩取落点最靠后的那一次,与记录先后无关;落点不在这条分支上的不算', () => {
    const more = extend(records, [
      { type: 'message/user', data: { id: 'm4', branchId: 'b1', content: 'b1 第二句', attachments: [], source: 'user' } },
      { type: 'session/compacted', data: { throughMessageId: 'm4', summary: 'b1 的摘要', by: 'ext:compaction' } },
      { type: 'session/compacted', data: { throughMessageId: 'm3', summary: '晚记但落点靠前', by: 'ext:compaction' } },
    ])
    const fold = foldAll('meta', more)
    expect(compactionOn(branchTimeline(fold, 'b1'), fold)?.summary).toBe('b1 的摘要')
    expect(compactionOn(branchTimeline(fold, 'main'), fold)?.summary).toBe('前文摘要')
  })
})

const label = (entry: TimelineEntry): string => (entry.kind === 'user' ? entry.message.id : `${entry.message.id}#${entry.requestIndex ?? '-'}`)
const labels = (records: readonly SealedSessionRecord[], branchId = 'main'): string[] => branchTimeline(foldAll('t', records), branchId).map(label)
const withoutReadPoints = (records: readonly SealedSessionRecord[]): SealedSessionRecord[] =>
  records.map((record) => (record.type === 'request/recipe' ? { ...record, data: { ...record.data, readThrough: undefined } } : record))
const startRun = (runId: string, branchId: string, userMessageId: string): SessionRecord => ({
  type: 'run/start', data: { runId, branchId, userMessageId, origin: { sessionId: 't', messageId: userMessageId }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } },
})

describe('分支时间线(branchTimeline):用户消息按序号,每一步排在它的读点之后', () => {
  it('steering-read 金样:读点之前到的话排在这一步之前,之后到的排在这一步之后;同一轮里没有话隔开的几步紧挨着', () => {
    expect(labels(readLedger('steering-read'))).toEqual(['m1', 'r1#0', 'm2', 'r1#1', 'm3', 'r2#0', 'm4', 'r2#1', 'm5', 'r2#2', 'm6', 'r3#0', 'm7'])
  })

  it('一步的条目带这一步的全部输出:文字与工具调用在同一步里,工具结果挂在调用上,中间到的话不把它们拆开', () => {
    const steps = branchTimeline(foldAll('t', readLedger('steering-read')), 'main').filter((entry) => entry.kind === 'step' && entry.message.id === 'r2')
    expect(steps.map((entry) => [entry.kind === 'step' ? entry.requestIndex : null, entry.kind === 'step' ? entry.parts.map((part) => part.kind) : []])).toEqual([[0, ['text', 'tool']], [1, ['text']], [2, ['text']]])
    expect(steps[0].kind === 'step' ? steps[0].parts[1] : null).toMatchObject({ kind: 'tool', id: 't1', status: 'done', ok: true })
  })

  it('读点是记下来的事实:同一本账去掉 readThrough,按「配方序号减一」回退,压缩那几秒里到的 m2 会被当成第 0 步就看到了', () => {
    expect(labels(withoutReadPoints(readLedger('steering-read'))).slice(0, 4)).toEqual(['m1', 'm2', 'r1#0', 'r1#1'])
  })

  it('老账本(配方没有 readThrough)照常摆:steering 金样里 m2 在请求 1 之前,m4、m5 在 r2 的请求 1 之前,中止前没等到下一次请求的 m6 在这一轮之后', () => {
    expect(labels(readLedger('steering'))).toEqual(['m1', 'r1#0', 'm2', 'r1#1', 'm3', 'r2#0', 'm4', 'm5', 'r2#1', 'm6'])
  })

  it('还没发过请求的一轮摆在 run/start 的位置;第一次读点落账之后,读点之前到的话挪到它前面', () => {
    const records = readLedger('steering-read').filter((r) => r.seq <= 5)
    expect(labels(records)).toEqual(['m1', 'r1#-', 'm2'])
    const recipe = readLedger('steering-read').find((r): r is Extract<SealedSessionRecord, { type: 'request/recipe' }> => r.type === 'request/recipe')!
    expect(labels(extend(records, [{ type: recipe.type, data: { ...recipe.data, readThrough: 5 } }]))).toEqual(['m1', 'm2', 'r1#0'])
  })

  it('排队的话(queuedFor)摆在为它起的那一轮之前,at 是那一轮的 seq;那一轮还没起就不摆', () => {
    const timeline = branchTimeline(foldAll('relay', readLedger('origin-queue-notice')), 'main')
    expect(timeline.map((entry) => [label(entry), entry.at])).toEqual([['m1', 3], ['r1#0', 4], ['m2', 10], ['r2#0', 10]])
    expect(labels(readLedger('origin-queue-notice').filter((r) => r.seq <= 9))).toEqual(['m1', 'r1#0'])
  })

  it('删了的消息不在时间线上', () => {
    const records = readLedger('steering-read')
    expect(labels(extend(records, [{ type: 'message/deleted', data: { messageId: 'm4' } }, { type: 'message/deleted', data: { messageId: 'r1' } }])).slice(0, 6)).toEqual(['m1', 'm2', 'm3', 'r2#0', 'r2#1', 'm5'])
  })
})

describe('分支时间线:父分支截到落点那一条(含)为止,按时间线截', () => {
  it('从插话那条用户消息开的分支(重试):父分支截在它这里,原来那一轮在它之后的几步不跟过来', () => {
    const records = extend(readLedger('steering-read'), [
      { type: 'branch/created', data: { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm4' } },
      startRun('r9', 'b1', 'm4'),
    ])
    expect(labels(records, 'b1')).toEqual(['m1', 'r1#0', 'm2', 'r1#1', 'm3', 'r2#0', 'm4', 'r9#-'])
    expect(messagesOnBranch(foldAll('t', records), 'b1').map((m) => m.id)).toEqual(['m1', 'r1', 'm2', 'm3', 'r2', 'm4', 'r9'])
  })

  it('从一轮回答开的分支(改了再发):父分支截到这一轮最后一步,插在它各步之间的话一起带上', () => {
    const records = extend(readLedger('steering-read'), [
      { type: 'branch/created', data: { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'r1' } },
      { type: 'message/user', data: { id: 'x1', branchId: 'b1', content: '改过的', attachments: [], source: 'user' } },
    ])
    expect(labels(records, 'b1')).toEqual(['m1', 'r1#0', 'm2', 'r1#1', 'x1'])
  })

  it('从排队的那条开的分支(重试排在别人那一轮后面的话):父分支截在它这里,同一组里排在它后面的话不跟过来', () => {
    const records = extend(readLedger('origin-queue-notice'), [
      { type: 'message/user', data: { id: 'm3', branchId: 'main', content: '同一组的下一句', attachments: [], source: 'user', queuedFor: 'r2' } },
      { type: 'branch/created', data: { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm2' } },
      startRun('r9', 'b1', 'm2'),
    ])
    expect(labels(records)).toEqual(['m1', 'r1#0', 'm2', 'm3', 'r2#0'])
    expect(labels(records, 'b1')).toEqual(['m1', 'r1#0', 'm2', 'r9#-'])
  })

  it('throughIndex 答一条消息在时间线上最后出现的位置:一轮是它的最后一步,不在线上答 -1', () => {
    const timeline = branchTimeline(foldAll('t', readLedger('steering-read')), 'main')
    expect([throughIndex(timeline, 'r2'), throughIndex(timeline, 'm4'), throughIndex(timeline, 'ghost')]).toEqual([9, 6, -1])
  })
})
