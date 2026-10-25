import type { BranchLink } from '@onething/contract/session-branch'
import type { FoldedMessage, FoldedSession } from '@onething/contract/session-fold'
import type { SessionPage } from '@onething/contract/session-turns'
import type { TurnBlock } from '@onething/contract/stages'

/**
 * **新后端的会话按页取:游标、拼页、借游标**(S4-b 笔 11;纯函数;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md`
 * §6 笔 11,契约 `session.page` 与 `session-turns.ts` 的 `pageOf`)。
 *
 * 冷载与往上翻不再拿整份 `session.get`(大会话一份几十 MB),而是 `session.page`:后端从内存里那份折账,按 B35 的轮从新往旧
 * 切一页,答一份**部分折账**(meta / branches / lastSeq 与整份一样;消息、通知、压缩、扩展原始记录、权限只这一页的)。
 * 机器(`chat-machine-next.ts`)手里于是是「最新那一页 + 翻上来的那几页 + 流上后来到的记录」拼成的一份折账;这只文件管
 * 三件纯事:
 *
 *  · **游标**(`PageCursor`):一条分支翻到哪了 —— 还有没有更早的、下一页从哪条消息之前取,以及已装载那一段**之前**的三样
 *    事实(`LoadedRange`):之前还有几条消息(压缩折痕数「压了几条」要加上它)、之前最后一轮的环境块(第一轮的上下文
 *    更新折痕跟它比)、这条分支的链(部分折账里缺分叉点那条消息时,契约 `onBranchChain` 会把父分支分叉之后的消息也判进来,
 *    所以按页答的那条链判);
 *  · **拼页**(`mergeOlderPage`):更早的那一页拼到手里那份前面。页按轮切、轮不拆,所以两页的消息不相交;通知 / 压缩 /
 *    扩展原始记录按 seq 归页,拼起来不重不漏(重了也按身份去掉);权限按 requestId。meta / branches / lastSeq 留手里那份 ——
 *    更早那一页答回来时后端可能又多落了几条,那几条照旧经流到、照旧折;它们碰得到的只有已经收场的旧轮(删消息、权限收尾),
 *    折两次是恒等的;
 *  · **借游标**(`derivedCursor`):那一页拉下来**之后**才开出来的分支(重试就是这样开的),它的全部消息都经流到了手里,
 *    分叉点之前那一段就是父分支已装载的那一段 —— 不用另取一页,借父分支的游标、在链头上接一环。拉页之前就有的分支
 *    (`knownAtPage` 里的)借不了:它分叉之后的消息不在手里,换过去要先取它自己那一页。
 */

/** 已装载那一段之前的事实(`folded-view.ts` 在部分折账上照样摆要的三格)。 */
export interface LoadedRange {
  /** 这条分支上已装载那一段之前还有几条消息。 */
  readonly messagesBefore: number
  /** 已装载那一段之前最后一轮的环境块;之前没有轮是 null。 */
  readonly blocksBefore: readonly TurnBlock[] | null
  /** 这条分支的链(契约 `branchChainOf` 的形):每一环的分支 id 与截到哪条 seq,null 是不截。 */
  readonly chain: readonly BranchLink[]
}

/** 一条分支翻到哪了。 */
export interface PageCursor extends LoadedRange {
  /** 这一串页是按哪条分支取的。 */
  readonly branchId: string
  /** 更早还有轮。 */
  readonly hasMoreBefore: boolean
  /** 翻下一页用的游标(已装载最早那一轮的第一条消息 id);没有更早的是 null。 */
  readonly before: string | null
}

/** 最新那一页(或换分支 / 重来时那一页)→ 游标。 */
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

/** 又往前接了一页:之前那三格换成这一页答的,分支与链不变(链按分支定,翻页不改它)。 */
export function withOlder(cursor: PageCursor, page: SessionPage): PageCursor {
  return {
    ...cursor,
    hasMoreBefore: page.hasMoreBefore,
    before: page.before,
    messagesBefore: page.messagesBefore,
    blocksBefore: page.blocksBefore,
  }
}

/** 按 seq 排、按键去重(先到的那一份留着:手里那份在前)。 */
function mergeBySeq<T extends { readonly seq: number }>(held: readonly T[], older: readonly T[], keyOf: (item: T) => string): readonly T[] {
  if (older.length === 0) return held
  const seen = new Set(held.map(keyOf))
  const fresh = older.filter((item) => !seen.has(keyOf(item)))
  if (fresh.length === 0) return held
  // `sort` 是稳定的:同 seq 的(不该有)按手里那份在前。
  return [...held, ...fresh].sort((a, b) => a.seq - b.seq)
}

const messageKey = (message: FoldedMessage): string => message.id

/**
 * 更早的那一页拼到手里那份前面(判词在文件头)。消息对象原样搬(`folded-view` 按对象身份记忆,拼页只多出那几条的成品);
 * 一条新的都没有就原样交回手里那份。
 */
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

/** 按游标对象身份记(游标一换,借出去的全作废);只记借得出的那几条(借不出的,下一条记录到了可能就借得出了)。 */
const derivedCache = new WeakMap<PageCursor, Map<string, PageCursor>>()

/**
 * 这条分支借不借得到 `base` 那一串页的游标(判词在文件头)。借得到答它自己的游标(链头接一环,之前那几格照抄父分支;
 * 从头开出来的分支之前什么都没有);借不到答 undefined —— 调用方去取这条分支自己的那一页。
 */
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

/**
 * **打开会话落在哪条分支**(U54 ①「最近有动静的那条」)在只有几页时的判法:每条分支取一页最新的一轮(`limit: 1`),
 * 所有页里没删的消息中 seq 最大的那一条所在的分支 —— 与整份上的 `folded-view.latestBranchOf` 同一个判据(最新那一条
 * 一定在它所在分支最新那一轮里)。一条消息都没有就是根分支。
 */
export function latestBranchAmong(pages: readonly SessionPage[], rootBranchId: string): string {
  let latest: FoldedMessage | undefined
  for (const page of pages) {
    for (const message of page.fold.messages) if (!message.deleted && (latest === undefined || message.seq > latest.seq)) latest = message
  }
  const branches = pages[0]?.fold.branches ?? {}
  return latest && latest.branchId in branches ? latest.branchId : rootBranchId
}
