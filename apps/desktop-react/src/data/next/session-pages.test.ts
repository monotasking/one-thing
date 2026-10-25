import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { branchChainOf } from '@onething/contract/session-branch'
import { fold as foldRecord, foldAll, type FoldedSession } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import { pageOf, type SessionPage } from '@onething/contract/session-turns'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { COMPACT_SEAM_ID_PREFIX, foldedView, latestBranchOf } from './folded-view'
import { cursorOf, derivedCursor, latestBranchAmong, mergeOlderPage, withOlder, type PageCursor } from './session-pages'

/**
 * 按页取(S4-b 笔 11):一页页拼起来、在部分折账上摆出来的,与整份摆出来的**逐字相等**;拼到一半时屏上是整份那一棵的
 * 一截尾巴(落点还没翻上来的压缩折痕不画)。拿契约的 `ledger-v1` 金样(每一份、每一条分支、几种页大小)与壳的大夹具
 * (`scripts/lib/seed-large-ledger-next.mjs`,400 条消息 / 900 次工具调用 / 收尾压过一次)各跑一遍。页按契约的 `pageOf`
 * 切(后端 `session.page` 就是它),过一遍 JSON 当作线上那一份(对象身份不与整份共用)。
 */

const FIXTURES = path.resolve(__dirname, '../../../../../packages/contract/__fixtures__/ledger-v1')
const NAMES = readdirSync(FIXTURES).filter((name) => name.endsWith('.jsonl')).map((name) => name.replace(/\.jsonl$/, ''))

function recordsOf(file: string): SealedSessionRecord[] {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as SealedSessionRecord)
}

/** 线上那一份:过一遍 JSON(后端序列化、渲染层解析)。 */
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function pageFrom(whole: FoldedSession, branchId: string, limit: number, before?: string): SessionPage {
  const page = pageOf(whole, branchId, { limit, ...(before ? { before } : {}) })
  if (!page) throw new Error(`切不出页:${branchId} before ${before}`)
  return wire(page)
}

const isSeam = (id: string) => id.startsWith(COMPACT_SEAM_ID_PREFIX)

/**
 * 从最新那一页往上一页页拼,每拼一次比一次:屏上是整份那一棵从第一条已装载的消息起的那一截(落点不在手里的折痕除外),
 * 每一条与整份那一条逐字相等;通知同理。拼完之后整棵逐字相等。答拼了几页。
 */
function pageThrough(whole: FoldedSession, branchId: string, limit: number): number {
  const full = foldedView(whole, [], { branchId })
  let page = pageFrom(whole, branchId, limit)
  let fold = page.fold
  let cursor: PageCursor = cursorOf(page)
  let pages = 1
  for (;;) {
    const view = foldedView(fold, [], { branchId, loaded: cursor })
    const held = new Set(fold.messages.map((m) => m.id))
    const first = view.messages.findIndex((m) => !isSeam(m.id))
    const from = first < 0 ? full.messages.length : full.messages.findIndex((m) => m.id === view.messages[first].id)
    const expected = full.messages.slice(Math.max(0, from)).filter((m) => {
      if (!isSeam(m.id)) return true
      const through = (JSON.parse(m.content) as { compactedThroughMessageId?: string }).compactedThroughMessageId
      return through !== undefined && held.has(through)
    })
    expect(view.messages, `${branchId} · 每页 ${limit} · 第 ${pages} 页`).toEqual(expected)
    const fullNotices = new Map(full.ledgerNotices.map((notice) => [notice.id, notice]))
    for (const notice of view.ledgerNotices) expect(notice, `${branchId} · 通知 ${notice.id}`).toEqual(fullNotices.get(notice.id))
    if (!cursor.hasMoreBefore) {
      expect(view.messages).toEqual(full.messages)
      expect(view.ledgerNotices).toEqual(full.ledgerNotices)
      expect([...view.shownRuns].sort()).toEqual([...full.shownRuns].sort())
      expect(cursor.messagesBefore).toBe(0)
      return pages
    }
    expect(cursor.before).not.toBeNull()
    page = pageFrom(whole, cursor.branchId, limit, cursor.before ?? undefined)
    fold = mergeOlderPage(fold, page.fold)
    cursor = withOlder(cursor, page)
    pages += 1
  }
}

describe('session-pages:金样一页页拼起来与整份逐字相等', () => {
  for (const name of NAMES) {
    it(`${name}:每条分支、每页 1 / 2 / 3 / 24 条`, () => {
      const whole = foldAll(name, recordsOf(path.join(FIXTURES, `${name}.jsonl`)))
      for (const branchId of Object.keys(whole.branches)) {
        for (const limit of [1, 2, 3, 24]) pageThrough(whole, branchId, limit)
      }
    })
  }
})

describe('session-pages:大夹具(400 条消息 / 900 次工具调用 / 收尾压过一次)', () => {
  let store = ''
  let whole: FoldedSession
  beforeAll(async () => {
    store = mkdtempSync(path.join(tmpdir(), 'session-pages-fixture-'))
    const fixture = path.resolve(__dirname, '../../../scripts/lib/seed-large-ledger-next.mjs')
    const { seedNextStore } = (await import(/* @vite-ignore */ fixture)) as { seedNextStore: (dir: string, options: object) => { large: { sessionId: string } } }
    // 形与门那一份相同,字节压小(行内结果 256B、配方窗口 40、不落 blob、不要小会话),几秒内造完。
    const seeded = seedNextStore(store, {
      large: { id: 'nx-large', targetBytes: 0, resultBytes: 256, recipeWindow: 40, largeResults: 0 },
      medium: { id: 'nx-medium', messages: 4, toolCalls: 2 },
      fillers: 0,
    })
    whole = foldAll(seeded.large.sessionId, recordsOf(path.join(store, 'sessions', seeded.large.sessionId, 'ledger.jsonl')))
  }, 60_000)
  afterAll(() => {
    if (store) rmSync(store, { recursive: true, force: true })
  })

  it('每页 24 条:拼完与整份逐字相等;最新那一页的压缩折痕数「压了几条」加上了之前那几条', () => {
    expect(whole.messages.length).toBe(400)
    const pages = pageThrough(whole, ROOT_BRANCH_ID, 24)
    expect(pages).toBeGreaterThan(10)
    const first = pageFrom(whole, ROOT_BRANCH_ID, 24)
    const seam = foldedView(first.fold, [], { loaded: cursorOf(first) }).messages.find((m) => isSeam(m.id))
    const full = foldedView(whole).messages.find((m) => isSeam(m.id))
    expect(seam).toBeDefined()
    expect(first.messagesBefore).toBeGreaterThan(0)
    expect(seam).toEqual(full)
  })

  it('最新那一页的第一轮:上下文更新折痕跟之前最后一轮的环境块比(与整份那一条相等)', () => {
    const first = pageFrom(whole, ROOT_BRANCH_ID, 24)
    expect(first.blocksBefore).not.toBeNull()
    const view = foldedView(first.fold, [], { loaded: cursorOf(first) })
    const firstUser = view.messages.find((m) => m.role === 'user')!
    const full = foldedView(whole).messages.find((m) => m.id === firstUser.id)
    expect(firstUser).toEqual(full)
  })

  it('每页 7 条(页界落在轮中间):照样逐字相等', () => {
    pageThrough(whole, ROOT_BRANCH_ID, 7)
  })
})

describe('session-pages:拼页', () => {
  it('一条新的都没有就原样交回手里那份;拼进来的消息按 seq 排、对象原样搬', () => {
    const whole = foldAll('basic-turn', recordsOf(path.join(FIXTURES, 'basic-turn.jsonl')))
    expect(mergeOlderPage(whole, whole)).toBe(whole)
    const newest = { ...whole, messages: whole.messages.slice(1) }
    const merged = mergeOlderPage(newest, { ...whole, messages: whole.messages.slice(0, 1) })
    expect(merged.messages).toEqual(whole.messages)
    expect(merged.messages[0]).toBe(whole.messages[0])
    expect(merged.lastSeq).toBe(newest.lastSeq)
  })
})

describe('session-pages:借游标(那一页之后才开出来的分支)', () => {
  /** 一条根分支上一问一答,再从那条用户消息开一条分支(重试)。 */
  function forked(): { whole: FoldedSession; after: FoldedSession; page: SessionPage } {
    const records = recordsOf(path.join(FIXTURES, 'basic-turn.jsonl'))
    const before = foldAll('basic', records)
    const user = before.messages.find((m) => m.role === 'user')!
    const page = wire(pageOf(before, ROOT_BRANCH_ID, { limit: 24 })!)
    const created = { seq: before.lastSeq + 1, time: 9_000, type: 'branch/created', data: { branchId: 'b1', parentBranchId: ROOT_BRANCH_ID, fromMessageId: user.id } } as SealedSessionRecord
    return { whole: foldRecord(before, created), after: foldRecord(page.fold, created), page }
  }

  it('分叉点在手里:借父分支的游标,链头接一环(与整份上的 branchChainOf 相同)', () => {
    const { whole, after, page } = forked()
    const base = cursorOf(page)
    const known = new Set(Object.keys(page.fold.branches))
    const cursor = derivedCursor(after, base, 'b1', known)
    expect(cursor).toBeDefined()
    expect(cursor!.chain).toEqual(branchChainOf(whole, 'b1'))
    expect(cursor).toMatchObject({ hasMoreBefore: base.hasMoreBefore, before: base.before, messagesBefore: base.messagesBefore })
    // 同一个游标借第二次是同一个对象(摆放按它的身份记)。
    expect(derivedCursor(after, base, 'b1', known)).toBe(cursor)
    expect(derivedCursor(after, base, ROOT_BRANCH_ID, known)).toBe(base)
  })

  it('拉页之前就有的分支借不了(它分叉之后的消息不在手里);分叉点不在手里也借不了', () => {
    const { after, page } = forked()
    const base = cursorOf(page)
    expect(derivedCursor(after, base, 'b1', new Set([...Object.keys(page.fold.branches), 'b1']))).toBeUndefined()
    const lost = { ...after, messages: [] }
    expect(derivedCursor(lost, base, 'b1', new Set(Object.keys(page.fold.branches)))).toBeUndefined()
  })
})

describe('session-pages:打开落在最近有动静的分支', () => {
  it('每条分支一页最新的一轮,seq 最大的那条消息所在的分支 —— 与整份上的 latestBranchOf 相同', () => {
    for (const name of NAMES) {
      const whole = foldAll(name, recordsOf(path.join(FIXTURES, `${name}.jsonl`)))
      const pages = Object.keys(whole.branches).map((branchId) => wire(pageOf(whole, branchId, { limit: 1 })!))
      expect(latestBranchAmong(pages, ROOT_BRANCH_ID), name).toBe(latestBranchOf(whole))
    }
  })
})

describe('session-pages:部分折账里缺分叉点那条消息', () => {
  /** basic-turn 之后从 m1 开一条 b1、在 b1 上再聊一轮;b1 最新那一页(每页 1 条)里没有分叉点 m1。 */
  function deepBranch(): { whole: FoldedSession; page: SessionPage; later: SealedSessionRecord } {
    const records = recordsOf(path.join(FIXTURES, 'basic-turn.jsonl'))
    let seq = records.at(-1)!.seq
    const next = (type: string, data: Record<string, unknown>) => ({ seq: (seq += 1), time: 3000 + seq, type, data }) as SealedSessionRecord
    const env = { providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }
    records.push(
      next('branch/created', { branchId: 'b1', parentBranchId: ROOT_BRANCH_ID, fromMessageId: 'm1' }),
      next('run/start', { runId: 'r2', branchId: 'b1', userMessageId: 'm1', origin: { sessionId: 'basic', messageId: 'm1' }, ...env }),
      next('part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: '再答一次', startedAt: 1, endedAt: 2 }),
      next('run/end', { runId: 'r2', outcome: 'completed' }),
      next('message/user', { id: 'm3', branchId: 'b1', content: '接着问', attachments: [], source: 'user' }),
      next('run/start', { runId: 'r3', branchId: 'b1', userMessageId: 'm3', origin: { sessionId: 'basic', messageId: 'm3' }, ...env }),
      next('part/end', { runId: 'r3', requestIndex: 0, partIndex: 0, kind: 'text', content: '接着答', startedAt: 1, endedAt: 2 }),
      next('run/end', { runId: 'r3', outcome: 'completed' }),
    )
    const whole = foldAll('basic', records)
    const page = pageFrom(whole, 'b1', 1)
    // 流上后来到的:有人在根分支上接着聊(分叉之后,不在 b1 上)。
    const later = next('message/user', { id: 'mx', branchId: ROOT_BRANCH_ID, content: '根分支上的话', attachments: [], source: 'user' })
    return { whole, page, later }
  }

  it('流上后来到的父分支消息(分叉之后)不算这条分支的:按页答的那条链判,不按部分折账自己算的链', () => {
    const { page, later } = deepBranch()
    expect(page.fold.messages.some((m) => m.id === 'm1')).toBe(false)
    const fold = foldRecord(page.fold, later)
    const ids = foldedView(fold, [], { branchId: 'b1', loaded: cursorOf(page) }).messages.map((m) => m.id)
    expect(ids).toEqual(['m3', 'r3'])
    // 不带那条链(当成整份摆)就会把它摆进来 —— 这正是要按页答的链判的理由。
    expect(foldedView(fold, [], { branchId: 'b1' }).messages.map((m) => m.id)).toContain('mx')
  })
})
