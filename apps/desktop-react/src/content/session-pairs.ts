import { parseRefId, partsOfContent, refId } from '../workbench/kinds'
import { leavesOf } from '../workbench/tree'
import { CENTER_REGION } from '../workbench/regions'
import { leafSessionOf, sessionIdOfRef } from './session-ref'
import type { ContentRef } from '../workbench/kinds'
import type { PaneNode } from '../workbench/tree'

/**
 * **两条会话并成一格**(分屏的「会话那一半」)。
 *
 * 拼贴台里「两格并排」本来就是一种普通内容(`pair`),它自述 `composite.parts`
 * 交出左右两格。会话列表要知道「屏幕上哪两条会话此刻是并着的」—— 判据只读
 * 那一张自述表(`partsOfContent`),不点名任何一种内容:将来第三种复合内容
 * 只要左右都是会话,这里自动认得。
 *
 * 这一只文件治的是**列表那一半**:列表按这里交出的 pair 把两张卡片折成一行
 * (见 `expose/sidebar-model.ts`)。「点一行 = 切整格」那一半在
 * `content/session-open.ts`:一条会话已经开着时走召唤,整格标签被激活,不会
 * 只换其中一半。
 */

/** 一格两格内容如果是「两条会话」,交回左右两条的 id;别的答 null。 */
export function sessionPairIdsOf(ref: ContentRef): readonly [string, string] | null {
  const parts = partsOfContent(ref)
  if (!parts || parts.length !== 2) return null
  const left = sessionIdOfRef(parts[0])
  const right = sessionIdOfRef(parts[1])
  // 保留键(`session:new`)不是一条真会话,不能拿它去列表里找卡片。
  if (left === null || right === null || left === '' || right === '') return null
  return [left, right]
}

/**
 * 列表一行的 id 如果是「两条会话并成的格子」,交回那一格 ref。
 * 不是(普通会话 id / 别的行)答 null。
 */
export function sessionPairRefOfRowId(rowId: string): ContentRef | null {
  const ref = parseRefId(rowId)
  return ref && sessionPairIdsOf(ref) ? ref : null
}

export interface SessionPairEntry {
  /** 是哪一种合并:一格 `pair` 复合标签,还是中央区两片叶的分屏。 */
  readonly kind: 'pair' | 'split'
  /** `pair` 那一格自己的 ref;分屏没有单独一格,答 null。 */
  readonly ref: ContentRef | null
  /** 列表那一行的身份。`pair:…` 或 `split:<左>|<右>`。 */
  readonly refId: string
  /** 左右两条会话的 id,顺序即左右。 */
  readonly ids: readonly [string, string]
}

/** 分屏组的行 id:`split:<左 id>|<右 id>`。**唯一产地**。 */
const SPLIT_PREFIX = 'split:'
const splitRefIdOf = (a: string, b: string): string => `${SPLIT_PREFIX}${a}|${b}`

/** 列表一行的 id 如果是「中央区两片叶的分屏组」,交回左右两条会话 id。 */
export function sessionSplitIdsOfRowId(rowId: string): readonly [string, string] | null {
  if (!rowId.startsWith(SPLIT_PREFIX)) return null
  const rest = rowId.slice(SPLIT_PREFIX.length)
  const at = rest.indexOf('|')
  if (at <= 0 || at === rest.length - 1) return null
  return [rest.slice(0, at), rest.slice(at + 1)]
}

/** 列表一行的 id → 这一组两条会话的 id(复合两格 / 分屏组都认)。 */
export function sessionGroupIdsOfRowId(rowId: string): readonly [string, string] | null {
  const split = sessionSplitIdsOfRowId(rowId)
  if (split) return split
  const ref = sessionPairRefOfRowId(rowId)
  return ref ? sessionPairIdsOf(ref) : null
}

/**
 * 此刻**摆在桌上**的所有「两条会话并排」的格子。
 *
 * 只读树、不读隐藏表:藏起来的那一格已经不在屏幕上分屏了,列表里该让两条
 * 会话各自成行(点它们各自开,而不是假装它们还并着)。
 */
export function sessionPairsOf(regions: Readonly<Record<string, PaneNode>>): SessionPairEntry[] {
  const seen = new Set<string>()
  const out: SessionPairEntry[] = []
  const take = (ref: ContentRef) => {
    const ids = sessionPairIdsOf(ref)
    if (!ids) return
    const id = refId(ref)
    if (seen.has(id)) return
    seen.add(id)
    out.push({ kind: 'pair', ref, refId: id, ids })
  }
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) for (const tab of leaf.tabs) take(tab)
  }
  return out
}

/**
 * **中央区此刻是不是两片叶、各看一条会话**(多叶分屏)。是就交出左右两条 id。
 * 这是用户实际使用的分屏形态(`PaneTree` 的两片 `PaneLeaf`),不是 `pair` 复合。
 *
 * 只认**恰好两片叶**:三片以上时列表怎么合并还没有拍板;先不把第三片卷进来。
 */
export function sessionSplitGroupEntryOf(ids: readonly [string, string]): SessionPairEntry {
  return { kind: 'split', ref: null, refId: splitRefIdOf(ids[0], ids[1]), ids }
}

export function sessionSplitGroupOf(regions: Readonly<Record<string, PaneNode>>): SessionPairEntry | null {
  const center = regions[CENTER_REGION]
  if (!center) return null
  const leaves = leavesOf(center)
  if (leaves.length !== 2) return null
  const left = leafSessionOf(leaves[0])
  const right = leafSessionOf(leaves[1])
  if (left === null || right === null || left === '' || right === '' || left === right) return null
  return sessionSplitGroupEntryOf([left, right])
}

/**
 * 列表用的全部合并组:先 `pair` 复合,再**存下来的**分屏组与当前分屏组(互不重叠)。
 *
 * `stored` 是「用户合并过一次,就算后来切到别的 session、分屏暂时不在屏上,
 * 这两个 session 在列表里仍是一个 item」那一份账(见 `content/session-groups`)。
 */
export function sessionGroupsOf(
  regions: Readonly<Record<string, PaneNode>>,
  stored: readonly { readonly ids: readonly [string, string] }[] = [],
): SessionPairEntry[] {
  const groups = sessionPairsOf(regions)
  const add = (entry: SessionPairEntry) => {
    if (groups.some((group) => group.ids.some((id) => entry.ids.includes(id)))) return
    groups.push(entry)
  }
  const current = sessionSplitGroupOf(regions)
  if (current) add(current)
  for (const group of stored) {
    if (!Array.isArray(group.ids) || group.ids.length !== 2) continue
    add(sessionSplitGroupEntryOf(group.ids))
  }
  return groups
}

