import { PAIR_JOIN } from '../content/kinds/pair-ref'
import type { SessionPairEntry } from '../content/session-pairs'
import { isRoomChildKind, isRoomKind } from './row-kinds'
import type { SessionSummary } from './types'

/**
 * **旧会话树里的合并项**(2026-11-17)。
 *
 * 新列表(`expose/sidebar-model.ts`)按卡片折行;旧树(`expose/list-model.ts`)
 * 的模型只认 `SessionSummary`。这里把「屏幕上并着的两条会话」折成**一条合成
 * 会话**交给旧模型:
 *  · `id` 仍用**左格那条会话的 id**——键盘序列 / 选中 / 打开态都继续按真实
 *    会话走(点它进入时,召唤机会点亮整格分屏);
 *  · `title` = `A ⫽ B`,筛选时两边任一命中都算命中;
 *  · `updatedAt` 取较新、置顶取两边任一,分节与排序因此按这一对里更活跃的那条走。
 *
 * 它只在**两条都是顶层普通会话**时折:`roomId` 不为空(线程 / 派工)或本身是
 * 房间的不折 —— 那两种在树上已经有父子位置,合成一行会把子行变成孤儿。
 */
export interface ListSessionPair {
  readonly kind: 'pair' | 'split'
  readonly refId: string
  readonly ids: readonly [string, string]
  readonly primary: SessionSummary
  readonly other: SessionSummary
}

export interface CollapsedSessionPairs {
  /** 交给 `buildListModel` 的那份名册(合并项已替换掉两条原始会话)。 */
  readonly sessions: SessionSummary[]
  /** 行 id(= 左格会话 id)→ 这一对。渲染层按它画两个人名 / 派动作。 */
  readonly byRow: ReadonlyMap<string, ListSessionPair>
  /** 两条会话的 id → 合并后那一行的 id。 */
  readonly rowOfSession: ReadonlyMap<string, string>
}

/**
 * 一条会话在列表里落在哪一行。屏上并着的那一对,两半都落到左格那一行;
 * 别的一格不变。键盘的「当前在哪一行」据此夹持。
 */
export function rowIdOfSession(
  sessionId: string | null | undefined,
  pairs: readonly SessionPairEntry[] | undefined,
): string | null {
  if (!sessionId) return null
  if (!pairs) return sessionId
  for (const pair of pairs) {
    if (pair.ids[0] === sessionId || pair.ids[1] === sessionId) return pair.ids[0]
  }
  return sessionId
}

export function collapseSessionPairs(
  sessions: readonly SessionSummary[],
  pairs: readonly SessionPairEntry[],
): CollapsedSessionPairs {
  if (pairs.length === 0) {
    return { sessions: sessions as SessionSummary[], byRow: new Map(), rowOfSession: new Map() }
  }

  const byId = new Map(sessions.map((session) => [session.id, session]))
  const byRow = new Map<string, ListSessionPair>()
  const rowOfSession = new Map<string, string>()
  const replaced = new Map<string, SessionSummary>()
  const consumed = new Set<string>()

  for (const pair of pairs) {
    if (rowOfSession.has(pair.ids[0]) || rowOfSession.has(pair.ids[1])) continue
    const primary = byId.get(pair.ids[0])
    const other = byId.get(pair.ids[1])
    if (!primary || !other) continue
    if (!topLevel(primary) || !topLevel(other)) continue
    if (consumed.has(primary.id) || consumed.has(other.id)) continue
    consumed.add(primary.id)
    consumed.add(other.id)
    byRow.set(primary.id, { kind: pair.kind, refId: pair.refId, ids: pair.ids, primary, other })
    rowOfSession.set(primary.id, primary.id)
    rowOfSession.set(other.id, primary.id)
    replaced.set(primary.id, {
      ...primary,
      title: `${primary.title}${PAIR_JOIN}${other.title}`,
      updatedAt: Math.max(primary.updatedAt, other.updatedAt),
      isPinned: primary.isPinned || other.isPinned,
      // 筛选按「两边任一」命中(判据在 `list-model.sessionMatchesQuery`)。
      preview: [primary.preview, other.preview].filter(Boolean).join('\n'),
      digest: primary.digest ?? other.digest,
    })
  }

  if (replaced.size === 0) {
    return { sessions: sessions as SessionSummary[], byRow, rowOfSession }
  }
  const out: SessionSummary[] = []
  for (const session of sessions) {
    if (consumed.has(session.id) && !replaced.has(session.id)) continue
    out.push(replaced.get(session.id) ?? session)
  }
  return { sessions: out, byRow, rowOfSession }
}

function topLevel(session: SessionSummary): boolean {
  return session.roomId === null && !isRoomKind(session.kind) && !isRoomChildKind(session.kind)
}
