import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { branchTimeline, type TimelineEntry } from '../session-branch.js'
import { foldAll } from '../session-fold.js'
import type { SealedSessionRecord } from '../session-records.js'
import { blobPlaceholder, clipChars, contentText, firstLineOf, formatLocalTime, turnIndexOf, turnsOf, type SessionTurn } from '../session-turns.js'

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../__fixtures__/ledger-v1')

function readLedger(name: string): SealedSessionRecord[] {
  return readFileSync(path.join(dir, `${name}.jsonl`), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as SealedSessionRecord)
}

const label = (entry: TimelineEntry): string => (entry.kind === 'user' ? entry.message.id : `${entry.message.id}#${entry.requestIndex ?? '-'}`)
const shape = (turns: readonly SessionTurn[]): unknown[] => turns.map((turn) => [turn.id, turn.time, turn.run?.id ?? null, turn.entries.map(label)])
const turnsIn = (records: readonly SealedSessionRecord[]): SessionTurn[] => turnsOf(branchTimeline(foldAll('t', records), 'main'))

describe('按轮切与两头共用的小件', () => {
  it('turnsOf 按分支时间线分轮:一轮 = 起头的用户消息加那一轮的各步,夹在步之间的话(插话)归这一轮;读点之后没等到下一步就收场的话自成一轮(还没人答);steering-read 金样', () => {
    const turns = turnsIn(readLedger('steering-read'))
    expect(shape(turns)).toEqual([
      ['m1', 7002, 'r1', ['m1', 'r1#0', 'm2', 'r1#1']],
      ['m3', 7012, 'r2', ['m3', 'r2#0', 'm4', 'r2#1', 'm5', 'r2#2']],
      ['m6', 7028, 'r3', ['m6', 'r3#0']],
      ['m7', 7031, null, ['m7']],
    ])
    expect([turnIndexOf(turns, 'm4'), turnIndexOf(turns, 'r2'), turnIndexOf(turns, 'm7'), turnIndexOf(turns, 'ghost')]).toEqual([1, 1, 3, -1])
  })

  it('老账本(配方没有读点)照时间线分:steering 金样里 m4、m5 都在 r2 的第 1 步之前,归 r2 那一轮;排队的话归为它起的那一轮', () => {
    expect(shape(turnsIn(readLedger('steering'))).map((turn) => (turn as unknown[])[3])).toEqual([
      ['m1', 'r1#0', 'm2', 'r1#1'],
      ['m3', 'r2#0', 'm4', 'm5', 'r2#1'],
      ['m6'],
    ])
    expect(shape(turnsIn(readLedger('origin-queue-notice'))).map((turn) => (turn as unknown[])[3])).toEqual([['m1', 'r1#0'], ['m2', 'r2#0']])
  })

  it('删了的不在时间线上也就不在轮里;起头的用户消息删了,那一轮从它的第一步起,id 与时间取那一轮的', () => {
    const records = readLedger('steering-read')
    const last = records[records.length - 1]
    const deleted = [...records, { type: 'message/deleted', data: { messageId: 'm1' }, seq: last.seq + 1, time: last.time + 1 } as SealedSessionRecord]
    expect(shape(turnsIn(deleted))[0]).toEqual(['r1', 7003, 'r1', ['r1#0', 'm2', 'r1#1']])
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
