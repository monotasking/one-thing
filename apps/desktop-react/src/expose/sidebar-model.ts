import type { SidebarCard, SidebarDir, SidebarThreadRow, SidebarThreadStatus } from '../data/sessions-sidebar'
import { dayDistance } from './sections'
import { relativeTime, type RelativeTimeLabel } from './transitions'

/**
 * **新会话列表的分组与排序**(S4-b 笔 5;交接 U58,样例页 `docs/session-list-proposal-2026-10.html`)。纯函数。
 *
 * 一张列表只留一层分组(用户最难受的是范围栏与时间分节两层叠在一起):
 *  · **聊天模式**:只列聊天会话,按日期分节 —— 置顶 / 今天 / 昨天 / 更早;节里按最近活动排;
 *  · **编程模式**:按工作目录分组,一个目录一组;组里置顶的在最上,其余按最近活动排;项目是它目录组里的一行
 *    (它的活动算上它的线程);线程不进侧栏。哪些目录成组由后端的目录清单说(手动加的 + 有会话的 − 隐藏的),
 *    组的先后见 `DIR_GROUP_ORDER`。
 *
 * 归哪种模式只看种类(`sidebarModeOf`):`chat` 进聊天,`coding` / `project` 进编程,带父项目的线程哪儿都不进。
 * 接 IM 的渠道会话是 `chat` 种 —— 它们没有工作目录,是一段对话,所以进聊天模式,与别的聊天同一张表、同一种行。
 *
 * 样例页上三处候选用户 10-24 选定(与派工单先用的一致),各做成下面一处常量 / 一张小表,换起来只改一行:
 * 看板位置(本笔不做项目视图,不在这里)、目录组头写法(`DIR_HEAD`)、失败的线程亮不亮点(`PROJECT_LIGHT`);
 * 组的先后(`DIR_GROUP_ORDER`)同样一处。
 */

export type SidebarMode = 'chat' | 'coding'

/** 一张卡片归哪种模式;线程(带父项目)不进侧栏,答 `null`。 */
export function sidebarModeOf(card: SidebarCard): SidebarMode | null {
  if (card.parentId !== null) return null
  return card.kind === 'chat' ? 'chat' : 'coding'
}

/* ── 三处候选(用户 10-24 选定)──────────────────────────────────────────── */

/**
 * **目录组头怎么写**:`name` 只写目录名(候选 A,选定);`parent` 目录名 + 淡一档的上级路径(B);`tail2` 末两段(C)。
 * 两个同名目录分不出来的那一格由组头菜单顶上的完整路径兜着。
 */
export type DirHeadStyle = 'name' | 'parent' | 'tail2'
export const DIR_HEAD: DirHeadStyle = 'name'

/**
 * **线程的哪种状态让项目那一行亮点**:等同意与卡住是「要你处理」;失败也亮(候选 B,选定 —— 改成 A 只要把
 * `failed` 那一格写成 `null`)。点的说法分两种:有要你处理的说「有线程要你处理」,只有失败的说「有线程失败了」。
 */
export type ProjectLight = 'attention' | 'failed'
export const PROJECT_LIGHT: Readonly<Record<SidebarThreadStatus, ProjectLight | null>> = {
  'waiting-approval': 'attention',
  blocked: 'attention',
  failed: 'failed',
  running: null,
  completed: null,
  idle: null,
}

/**
 * **目录组的先后**:`first-seen` = 先进列表的在上面、新加的接在最后,不随活动跳(选定);`activity` = 后端的缺省
 * 次序(最近活动的在前)。`first-seen` 的「先后」记在本机(`expose/sidebar-store.ts` 的 `dirOrder`,按空间分),
 * 第一次见到一个空间时按「进列表的时刻」排一遍(见 `orderDirs`)。
 */
export type DirGroupOrder = 'first-seen' | 'activity'
export const DIR_GROUP_ORDER: DirGroupOrder = 'first-seen'

/* ── 行与节 ─────────────────────────────────────────────────────────────── */

export interface SidebarRow {
  readonly id: string
  readonly card: SidebarCard
  /** 排序与时间那一格用的时刻:会话是它自己的最近活动,项目再算上它的线程。 */
  readonly at: number
  /** 项目那一行亮不亮点(别的行恒为 `null`)。 */
  readonly light: ProjectLight | null
}

export type ChatSectionId = 'pinned' | 'today' | 'yesterday' | 'earlier'
export const CHAT_SECTION_IDS: readonly ChatSectionId[] = ['pinned', 'today', 'yesterday', 'earlier']

export interface ChatSection {
  readonly id: ChatSectionId
  readonly rows: readonly SidebarRow[]
}

export interface DirGroup {
  /** 目录的绝对路径(组的身份)。 */
  readonly dir: string
  readonly rows: readonly SidebarRow[]
  /** 组里有没有项目在亮点(组收起来时组头替它们亮)。 */
  readonly light: ProjectLight | null
}

/** 筛选:去掉首尾空白、不分大小写的子串。空词 = 不筛。 */
export function matchesQuery(text: string | null, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (text ?? '').toLowerCase().includes(q)
}

function visibleIn(card: SidebarCard, spaceId: string): boolean {
  return !card.archived && card.spaceId === spaceId
}

/** 按「置顶在前、其余最近活动在前」排(同时刻按 id,结果稳定)。 */
function byPinnedThenActivity(a: SidebarRow, b: SidebarRow): number {
  if (a.card.pinned !== b.card.pinned) return a.card.pinned ? -1 : 1
  if (a.at !== b.at) return b.at - a.at
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * 聊天模式的节:置顶 / 今天 / 昨天 / 更早,空节不出。置顶的只进置顶节(不再按日子出现一次)。
 * `now` 由调用方给(同一屏里的行不该因为渲染差了几毫秒落进不同的日子)。
 */
export function chatSections(
  cards: Iterable<SidebarCard>,
  options: { readonly spaceId: string; readonly now: number; readonly query: string },
): ChatSection[] {
  const buckets: Record<ChatSectionId, SidebarRow[]> = { pinned: [], today: [], yesterday: [], earlier: [] }
  for (const card of cards) {
    if (sidebarModeOf(card) !== 'chat' || !visibleIn(card, options.spaceId)) continue
    if (!matchesQuery(card.title, options.query)) continue
    const row: SidebarRow = { id: card.id, card, at: card.updatedAt, light: null }
    if (card.pinned) {
      buckets.pinned.push(row)
      continue
    }
    const days = dayDistance(card.updatedAt, options.now)
    buckets[days <= 0 ? 'today' : days === 1 ? 'yesterday' : 'earlier'].push(row)
  }
  return CHAT_SECTION_IDS.filter((id) => buckets[id].length > 0).map((id) => ({
    id,
    rows: buckets[id].sort(byPinnedThenActivity),
  }))
}

/** 一个项目看板上各行的状态。 */
export function statusesOf(rows: ReadonlyMap<string, SidebarThreadRow> | undefined): SidebarThreadStatus[] | undefined {
  return rows ? [...rows.values()].map((row) => row.status) : undefined
}

/** 一个项目的线程状态 → 那一行亮不亮、亮哪一种(有要你处理的就是 `attention`)。 */
export function projectLight(statuses: Iterable<SidebarThreadStatus> | undefined): ProjectLight | null {
  if (!statuses) return null
  let light: ProjectLight | null = null
  for (const status of statuses) {
    const one = PROJECT_LIGHT[status]
    if (one === 'attention') return 'attention'
    if (one === 'failed') light = 'failed'
  }
  return light
}

/**
 * 编程模式的组:`dirs` 是已经排好先后的目录(见 `orderDirs`),每个目录一组;没有行的目录照样成组(界面在组里画
 * 「在这里开始一个会话」)。卡片的工作目录不在清单里(被移除隐藏的、或清单还没重拉到的)不出现。
 *
 * 筛选:目录路径挑得中就整组留着;否则只留标题挑得中的行,一行都不剩的组不出。
 */
export function codingGroups(
  cards: Iterable<SidebarCard>,
  dirs: readonly string[],
  options: {
    readonly spaceId: string
    readonly query: string
    readonly threads: ReadonlyMap<string, ReadonlyMap<string, SidebarThreadRow>>
  },
): DirGroup[] {
  const listed = new Set(dirs)
  const rowsByDir = new Map<string, SidebarRow[]>()
  /** 项目的活动算上它的线程:线程没有自己的行,它们的动静落在项目那一行上。 */
  const threadAt = new Map<string, number>()
  const all = [...cards]
  for (const card of all) {
    if (card.parentId === null || card.archived) continue
    threadAt.set(card.parentId, Math.max(threadAt.get(card.parentId) ?? 0, card.updatedAt))
  }
  for (const card of all) {
    if (sidebarModeOf(card) !== 'coding' || !visibleIn(card, options.spaceId)) continue
    if (card.workdir === null || !listed.has(card.workdir)) continue
    const at = card.kind === 'project' ? Math.max(card.updatedAt, threadAt.get(card.id) ?? 0) : card.updatedAt
    const light = card.kind === 'project' ? projectLight(statusesOf(options.threads.get(card.id))) : null
    const rows = rowsByDir.get(card.workdir) ?? []
    rows.push({ id: card.id, card, at, light })
    rowsByDir.set(card.workdir, rows)
  }
  const groups: DirGroup[] = []
  for (const dir of dirs) {
    let rows = (rowsByDir.get(dir) ?? []).sort(byPinnedThenActivity)
    if (options.query.trim() && !matchesQuery(dir, options.query)) {
      rows = rows.filter((row) => matchesQuery(row.card.title, options.query))
      if (rows.length === 0) continue
    }
    groups.push({ dir, rows, light: strongest(rows.map((row) => row.light)) })
  }
  return groups
}

function strongest(lights: readonly (ProjectLight | null)[]): ProjectLight | null {
  if (lights.includes('attention')) return 'attention'
  return lights.includes('failed') ? 'failed' : null
}

/**
 * 目录组的先后。`activity` 档原样用后端的次序;`first-seen` 档(选定)以本机记着的先后为准 —— 记着的里面还在
 * 清单上的按原次序,清单上新出现的接在最后;新出现的几个之间(以及第一次见到这个空间、什么都没记着时)按
 * 「进列表的时刻」排:手动加的时刻与这个目录里最早那条会话的建立时刻取早的,同一时刻按路径。
 * 从清单上消失的不再记(移除之后再加回来,它是「新加的」,接在最后)。
 */
export function orderDirs(
  dirs: readonly SidebarDir[],
  remembered: readonly string[] | undefined,
  cards: Iterable<SidebarCard>,
  rule: DirGroupOrder = DIR_GROUP_ORDER,
): string[] {
  if (rule === 'activity') return dirs.map((dir) => dir.path)
  const present = new Set(dirs.map((dir) => dir.path))
  const kept = (remembered ?? []).filter((path) => present.has(path))
  const keptSet = new Set(kept)
  const fresh = dirs.filter((dir) => !keptSet.has(dir.path))
  if (fresh.length === 0) return kept
  const firstSession = new Map<string, number>()
  for (const card of cards) {
    if (card.workdir === null || card.parentId !== null || card.kind === 'chat') continue
    const at = card.createdAt || card.updatedAt
    firstSession.set(card.workdir, Math.min(firstSession.get(card.workdir) ?? Number.POSITIVE_INFINITY, at))
  }
  const enteredAt = (dir: SidebarDir) =>
    Math.min(dir.addedAt ?? Number.POSITIVE_INFINITY, firstSession.get(dir.path) ?? Number.POSITIVE_INFINITY, dir.activeAt || Number.POSITIVE_INFINITY)
  const sorted = [...fresh].sort((a, b) => enteredAt(a) - enteredAt(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return [...kept, ...sorted.map((dir) => dir.path)]
}

/** 目录组头的字(按 `DIR_HEAD`):`name` 是目录名,`parent` 是淡一档跟在后面的上级路径(只有 B 档有)。 */
export function dirHeadOf(path: string, style: DirHeadStyle = DIR_HEAD): { readonly name: string; readonly parent: string | null } {
  const parts = path.replace(/\/+$/, '').split('/').filter(Boolean)
  const name = parts.at(-1) ?? path
  if (style === 'tail2') return { name: parts.slice(-2).join('/') || path, parent: null }
  if (style === 'parent') return { name, parent: parts.length > 1 ? `/${parts.slice(0, -1).join('/')}/` : null }
  return { name, parent: null }
}

/**
 * 行尾那一小格时间。与旧树同一套读法(今天 = 时:分,昨天,一周内 = 星期几,再早 = 月日),只差一处:
 * 按日期分节的节里(聊天模式的今天 / 昨天 / 更早)昨天那一节已经由节头说了「昨天」,行上就写时:分(样例页)。
 */
export function rowTimeLabel(at: number, now: number, sectioned: boolean): RelativeTimeLabel {
  const label = relativeTime(at, now)
  if (!sectioned || label.kind !== 'yesterday') return label
  const date = new Date(at)
  return { kind: 'clock', hh: String(date.getHours()).padStart(2, '0'), mm: String(date.getMinutes()).padStart(2, '0') }
}

/* ── 键盘:树上看得见的节点 ─────────────────────────────────────────────── */

/** 树上一个节点(节头 / 会话行 / 「在这里开始一个会话」那一行)。 */
export type SidebarNode =
  | { readonly kind: 'head'; readonly id: string }
  | { readonly kind: 'row'; readonly id: string; readonly head: string }
  | { readonly kind: 'start'; readonly id: string; readonly head: string; readonly dir: string }

/** 节头的身份:聊天节是 `chat:<节>`,目录组是 `dir:<路径>`(也是收起记忆的键)。 */
export const chatHeadId = (id: ChatSectionId) => `chat:${id}`
export const dirHeadId = (dir: string) => `dir:${dir}`
/** 「在这里开始一个会话」那一行的身份。 */
export const startNodeId = (dir: string) => `start:${dir}`

/** 一种模式此刻看得见的节点,自上而下(收起的节只剩节头)。键盘走的就是这一串。 */
export function visibleNodes(
  mode: SidebarMode,
  chat: readonly ChatSection[],
  coding: readonly DirGroup[],
  collapsed: Readonly<Record<string, true>>,
): SidebarNode[] {
  const out: SidebarNode[] = []
  if (mode === 'chat') {
    for (const section of chat) {
      const head = chatHeadId(section.id)
      out.push({ kind: 'head', id: head })
      if (collapsed[head]) continue
      for (const row of section.rows) out.push({ kind: 'row', id: row.id, head })
    }
    return out
  }
  for (const group of coding) {
    const head = dirHeadId(group.dir)
    out.push({ kind: 'head', id: head })
    if (collapsed[head]) continue
    if (group.rows.length === 0) out.push({ kind: 'start', id: startNodeId(group.dir), head, dir: group.dir })
    for (const row of group.rows) out.push({ kind: 'row', id: row.id, head })
  }
  return out
}
