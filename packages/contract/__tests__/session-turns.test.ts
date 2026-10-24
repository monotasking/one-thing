import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { branchChainOf, branchTimeline, messagesOnBranch, onBranchChain, onChain, type TimelineEntry } from '../session-branch.js'
import { foldAll, type FoldedSession } from '../session-fold.js'
import type { SealedSessionRecord } from '../session-records.js'
import { blobPlaceholder, clipChars, contentText, firstLineOf, formatLocalTime, pageOf, turnIndexOf, turnsOf, type SessionPage, type SessionTurn } from '../session-turns.js'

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

const FIXTURES = readdirSync(dir).filter((name) => name.endsWith('.jsonl')).map((name) => name.slice(0, -'.jsonl'.length))

function pagesOf(fold: FoldedSession, branchId: string, limit: number): SessionPage[] {
  const pages: SessionPage[] = []
  let before: string | undefined
  for (;;) {
    const page = pageOf(fold, branchId, { limit, ...(before === undefined ? {} : { before }) })
    if (page === null) throw new Error(`翻不到 ${before}`)
    pages.push(page)
    if (!page.hasMoreBefore) return pages
    before = page.before!
  }
}

function merged(pages: readonly SessionPage[]): FoldedSession {
  const oldestFirst = [...pages].reverse()
  const pick = <T>(of: (page: SessionPage) => readonly T[]): T[] => oldestFirst.flatMap(of)
  const ext: Record<string, unknown[]> = {}
  for (const page of oldestFirst) for (const [id, node] of Object.entries(page.fold.ext)) ext[id] = [...(ext[id] ?? []), ...(node as unknown[])]
  const bySeq = <T extends { seq: number }>(items: T[]): T[] => items.sort((a, b) => a.seq - b.seq)
  return { ...pages[0].fold, messages: bySeq(pick((page) => page.fold.messages).slice()), notices: bySeq(pick((page) => page.fold.notices).slice()), compactions: bySeq(pick((page) => page.fold.compactions).slice()), permissions: pick((page) => page.fold.permissions), ext }
}

describe('按轮翻页(pageOf):session.page 的切法', () => {
  it('从最新的轮往前凑够 limit 条消息、轮不拆开;before 是上一页最早那一轮的第一条消息;答 hasMoreBefore、下一页的 before、这一页之前有几条消息、之前最后一轮的环境块;steering-read 金样', () => {
    const fold = foldAll('t', readLedger('steering-read'))
    const newest = pageOf(fold, 'main', { limit: 3 })!
    expect(newest.fold.messages.map((m) => m.id)).toEqual(['m6', 'r3', 'm7'])
    expect([newest.hasMoreBefore, newest.before, newest.messagesBefore]).toEqual([true, 'm6', 7])
    expect(newest.blocksBefore).toBe((fold.messages.find((m) => m.id === 'r2') as { environmentBlocks: unknown }).environmentBlocks)
    expect([newest.fold.meta, newest.fold.branches, newest.fold.lastSeq]).toEqual([fold.meta, fold.branches, fold.lastSeq])
    for (const message of newest.fold.messages) expect(message).toBe(fold.messages.find((m) => m.id === message.id))

    const middle = pageOf(fold, 'main', { limit: 3, before: 'm6' })!
    expect(middle.fold.messages.map((m) => m.id)).toEqual(['m3', 'r2', 'm4', 'm5'])
    expect([middle.hasMoreBefore, middle.before, middle.messagesBefore]).toEqual([true, 'm3', 3])
    const oldest = pageOf(fold, 'main', { limit: 3, before: 'm4' })!
    expect(oldest.fold.messages.map((m) => m.id)).toEqual(['m1', 'r1', 'm2'])
    expect([oldest.hasMoreBefore, oldest.before, oldest.messagesBefore, oldest.blocksBefore]).toEqual([false, null, 0, null])

    expect(pageOf(fold, 'main', { limit: 100 })!.fold.messages.map((m) => m.id)).toEqual(messagesOnBranch(fold, 'main').map((m) => m.id))
    expect(pageOf(fold, 'main', { limit: 3, before: 'ghost' })).toBeNull()
  })

  it('每份金样、每条分支、limit 1–5:一页页往前翻,消息、通知、压缩、扩展记录、权限不重不漏;拼起来的部分折账摆出的分支时间线与整份的一样;最新那一页单独摆,就是整份时间线从这一页起的那一段', () => {
    const label = (entry: TimelineEntry): string => (entry.kind === 'user' ? entry.message.id : `${entry.message.id}#${entry.requestIndex ?? '-'}`)
    for (const name of FIXTURES) {
      const fold = foldAll('t', readLedger(name))
      for (const branchId of Object.keys(fold.branches)) {
        const placed = new Set(branchTimeline(fold, branchId).map((entry) => entry.message.id))
        const waiting = new Set(messagesOnBranch(fold, branchId).filter((m) => m.role === 'user' && !m.deleted && m.queuedFor !== undefined && !placed.has(m.id)).map((m) => m.id))
        const visible = fold.messages.filter((m) => placed.has(m.id) || waiting.has(m.id)).map((m) => m.id)
        const full = branchTimeline(fold, branchId).map(label)
        const chainNotices = fold.notices.filter(onBranchChain(fold, branchId))
        for (let limit = 1; limit <= 5; limit++) {
          const pages = pagesOf(fold, branchId, limit)
          const all = merged(pages)
          const where = `${name} / ${branchId} / limit ${limit}`
          expect(all.messages.map((m) => m.id), where).toEqual(visible)
          expect(all.notices, where).toEqual(chainNotices)
          expect(all.compactions, where).toEqual(fold.compactions)
          expect(all.ext, where).toEqual(Object.fromEntries(Object.entries(fold.ext).map(([id, node]) => [id, node])))
          expect(branchTimeline(all, branchId).map(label), where).toEqual(full)
          const runs = new Set(all.messages.flatMap((m) => (m.role === 'assistant' ? [m.id] : [])))
          expect(all.permissions, where).toEqual(fold.permissions.filter((p) => runs.has(p.runId)))
          const newest = pages[0]
          const tail = branchTimeline(newest.fold, branchId).map(label)
          expect(full.slice(full.length - tail.length), where).toEqual(tail)
          expect(pages.map((page) => page.messagesBefore), where).toEqual(pages.map((page) => visible.length - page.fold.messages.length - pages.slice(0, pages.indexOf(page)).reduce((n, p) => n + p.fold.messages.length, 0)))
          expect(newest.chain, where).toEqual(branchChainOf(fold, branchId))
          expect(chainNotices.every(onChain(newest.chain)), where).toBe(true)
        }
      }
    }
  })

  it('通知与压缩按 seq 归到它在整份上画在哪一格之前的那一页(origin-queue-notice:n1、n2 在 m2 之前,n3 在最后,三条都归最新那一页)', () => {
    const fold = foldAll('t', readLedger('origin-queue-notice'))
    const [newest, older] = pagesOf(fold, 'main', 1)
    expect(newest.fold.messages.map((m) => m.id)).toEqual(['m2', 'r2'])
    expect(newest.fold.notices.map((n) => n.id)).toEqual(['n1', 'n2', 'n3'])
    expect(older.fold.messages.map((m) => m.id)).toEqual(['m1', 'r1'])
    expect(older.fold.notices).toEqual([])
  })
})

