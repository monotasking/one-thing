import type { BranchLink } from '@onething/contract/session-branch'
import type { FoldedMessage, FoldedSession } from '@onething/contract/session-fold'
import type { SessionPage } from '@onething/contract/session-turns'
import type { TurnBlock } from '@onething/contract/stages'


export interface LoadedRange {
  readonly messagesBefore: number
  readonly blocksBefore: readonly TurnBlock[] | null
  readonly chain: readonly BranchLink[]
}

export interface PageCursor extends LoadedRange {
  readonly branchId: string
  readonly hasMoreBefore: boolean
  readonly before: string | null
}

export function cursorOf(page: SessionPage): PageCursor {
  return {
    branchId: page.branchId,
    hasMoreBefore: page.hasMoreBefore,
    before: page.before,
    messagesBefore: page.messagesBefore,
    blocksBefore: page.blocksBefore,
    chain: page.chain,
  }
}

export function withOlder(cursor: PageCursor, page: SessionPage): PageCursor {
  return {
    ...cursor,
    hasMoreBefore: page.hasMoreBefore,
    before: page.before,
    messagesBefore: page.messagesBefore,
    blocksBefore: page.blocksBefore,
  }
}

function mergeBySeq<T extends { readonly seq: number }>(held: readonly T[], older: readonly T[], keyOf: (item: T) => string): readonly T[] {
  if (older.length === 0) return held
  const seen = new Set(held.map(keyOf))
  const fresh = older.filter((item) => !seen.has(keyOf(item)))
  if (fresh.length === 0) return held
  return [...held, ...fresh].sort((a, b) => a.seq - b.seq)
}

const messageKey = (message: FoldedMessage): string => message.id

export function mergeOlderPage(fold: FoldedSession, older: FoldedSession): FoldedSession {
  const messages = mergeBySeq(fold.messages, older.messages, messageKey)
  const notices = mergeBySeq(fold.notices, older.notices, (notice) => notice.id)
  const compactions = mergeBySeq(fold.compactions, older.compactions, (compaction) => String(compaction.seq))
  const heldPermissions = new Set(fold.permissions.map((permission) => permission.requestId))
  const freshPermissions = older.permissions.filter((permission) => !heldPermissions.has(permission.requestId))
  const permissions = freshPermissions.length === 0 ? fold.permissions : [...freshPermissions, ...fold.permissions]
  let ext = fold.ext
  for (const [id, node] of Object.entries(older.ext)) {
    const held = fold.ext[id]
    if (!Array.isArray(node)) {
      if (held === undefined) ext = { ...ext, [id]: node }
      continue
    }
    const merged = Array.isArray(held)
      ? mergeBySeq(held as ReadonlyArray<{ readonly seq: number }>, node as ReadonlyArray<{ readonly seq: number }>, (record) => String(record.seq))
      : node
    if (merged !== held) ext = { ...ext, [id]: merged }
  }
  if (messages === fold.messages && notices === fold.notices && compactions === fold.compactions && permissions === fold.permissions && ext === fold.ext) return fold
  return { ...fold, messages, notices, compactions, permissions, ext }
}

const derivedCache = new WeakMap<PageCursor, Map<string, PageCursor>>()

export function derivedCursor(fold: FoldedSession, base: PageCursor, branchId: string, knownAtPage: ReadonlySet<string>): PageCursor | undefined {
  if (branchId === base.branchId) return base
  const memo = derivedCache.get(base)
  const hit = memo?.get(branchId)
  if (hit) return hit
  const branch = fold.branches[branchId]
  if (!branch || branch.parentBranchId === null || knownAtPage.has(branchId)) return undefined
  const parent = derivedCursor(fold, base, branch.parentBranchId, knownAtPage)
  if (!parent) return undefined
  let untilSeq = 0
  if (branch.fromMessageId !== null) {
    const fork = fold.messages.find((message) => message.id === branch.fromMessageId)
    if (!fork) return undefined
    untilSeq = fork.seq
  }
  const [head, ...rest] = parent.chain
  const chain: readonly BranchLink[] = head === undefined ? [{ branchId, untilSeq: null }] : [{ branchId, untilSeq: null }, { ...head, untilSeq }, ...rest]
  const cursor: PageCursor = branch.fromMessageId === null
    ? { branchId, hasMoreBefore: false, before: null, messagesBefore: 0, blocksBefore: null, chain }
    : { ...parent, branchId, chain }
  const table = memo ?? new Map<string, PageCursor>()
  table.set(branchId, cursor)
  derivedCache.set(base, table)
  return cursor
}

export function latestBranchAmong(pages: readonly SessionPage[], rootBranchId: string): string {
  let latest: FoldedMessage | undefined
  for (const page of pages) {
    for (const message of page.fold.messages) if (!message.deleted && (latest === undefined || message.seq > latest.seq)) latest = message
  }
  const branches = pages[0]?.fold.branches ?? {}
  return latest && latest.branchId in branches ? latest.branchId : rootBranchId
}
