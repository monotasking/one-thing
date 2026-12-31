import type { SidebarCard, SidebarDir, SidebarThreadRow, SidebarThreadStatus } from '../data/sessions-sidebar'
import type { AutomationView } from '../data/automations-backend'
import { dayDistance } from './sections'
import { relativeTime, type RelativeTimeLabel } from './transitions'

/**
 * **新会话列表的分组与排序**(S4-b 笔 5;交接 U58 / **U60**,样例页 `docs/ui-proposals-2026-10-25.html` 方案一)。纯函数。
 *
 * 一张列表只留一层分组(用户最难受的是范围栏与时间分节两层叠在一起):
 *  · **聊天模式**:只列聊天会话,按日期分节 —— 置顶 / 今天 / 昨天 / 更早;节里按最近活动排;
 *  · **编程模式**:最上面平铺一节「项目」,一个项目一行(它的活动算上它的线程),**不进任何目录组**(U60 推翻了
 *    U58 的「项目是它目录组里的一行」—— 用户原话:项目就是一个单独的 item,没有分组的概念);下面按工作目录分组,
 *    一个目录一组,组里只有普通编程会话,置顶的在最上,其余按最近活动排;线程不进侧栏。哪些目录成组由后端的目录
 *    清单说(手动加的 + 有会话的 − 隐藏的;只有项目的目录照样成组、组里空着,样例页同样),组的先后见
 *    `DIR_GROUP_ORDER`。
 *
 * 归哪种模式只看种类(`sidebarModeOf`):`chat` 进聊天,`coding` / `project` 进编程,带父项目的线程哪儿都不进。
 * 接 IM 的渠道会话是 `chat` 种 —— 它们没有工作目录,是一段对话,所以进聊天模式,与别的聊天同一张表、同一种行。
 *
 * 旧样例页(`docs/session-list-proposal-2026-10.html`)上三处候选用户 10-24 选定,U60 照旧,各做成下面一处常量 /
 * 一张小表,换起来只改一行:
 * 看板位置(本笔不做项目视图,不在这里)、目录组头写法(`DIR_HEAD`)、失败的线程亮不亮点(`PROJECT_LIGHT`);
 * 组的先后(`DIR_GROUP_ORDER`)同样一处。
 */

export type SidebarMode = 'chat' | 'coding'

/** 一张卡片归哪种模式;线程(带父项目)不进侧栏,答 `null`。 */
/**
 * **列表拿哪一格当「最近活动」**(2026-10-27)。
 *
 * 读 `lastUserMessageAt`,不是 `updatedAt`:后者会被账本里**任何**一条记录推高
 * (`run/end`、`permission/waived`、改名……),于是 AI 每回一句,那条会话就在组内
 * 重排一次、还可能跨过「今天 / 昨天」的边界(用户:「AI 在回复的过程中它也会来回
 * 上下排序」)。
 *
 * 没发过消息(新建)按 `createdAt` 兜底 —— 它不该掉到最底下。
 */
export function activityOf(card: SidebarCard): number {
  /*
   * **兜底必须是 `updatedAt`,不是 `createdAt`**(2026-10-28,用户:「有时按发送时间、
   * 有时按创建时间,同一个列表里两把尺」)。
   *
   * 卡片这一格可能缺席:首屏整表重拉来的卡片与推送就地折出来的卡片**不是同一份**,
   * 一边带、一边不带。原来这里退到 `createdAt`,于是同一个列表里:
   *   · 刚发过消息的那几条(推送带来的,有这一格)→ 按发送时间;
   *   · 其余的(首屏 list 来的,没这一格)→ 按创建时间。
   * 两套判据混在一起,看起来就是「排序在两种规则之间跳」。
   *
   * 退到 `updatedAt` 之后,缺席的那些至少与「最近被写过」同序 —— 是**一种**行为,
   * 而不是两种。等卡片这一格到处都有值,这个兜底就自然退化成不命中。
   */
  return card.lastUserMessageAt ?? card.updatedAt
}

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

/**
 * 两条会话并成一格之后,列表里的一行(分屏的「合并项」)。
 *
 * `refId` 是那一格标签自己的 ref(点它 = 切整格);`ids` 的顺序就是左右。
 * 这只是**列表的输入**:哪两条会话此刻并着由 `content/session-pairs` 从拼贴台
 * 读出来,这里只负责把两张卡片折成一行。
 */
export interface SidebarPair {
  readonly refId: string
  readonly ids: readonly [string, string]
}

export interface SidebarRow {
  /** 行的身份:普通会话是会话 id,合并项是那一格标签的 refId。 */
  readonly id: string
  /** 这一行的主卡片(合并项里是左格)。 */
  readonly card: SidebarCard
  /** 排序与时间那一格用的时刻:会话是它自己的最近活动,项目再算上它的线程。 */
  readonly at: number
  /** 项目那一行亮不亮点(别的行恒为 `null`)。 */
  readonly light: ProjectLight | null
  /** 两条会话合并成的一行;缺席 = 普通一行。 */
  readonly pair?: { readonly refId: string; readonly other: SidebarCard }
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
  /** 组里的普通编程会话(项目不在这里)。 */
  readonly rows: readonly SidebarRow[]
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

/* ── 合并项(两条会话并排)──────────────────────────────────────────────── */

interface PairBuild {
  readonly pair: SidebarPair
  readonly primary: SidebarCard
  readonly other: SidebarCard
}

/**
 * 找出这一批卡片里**能折成一行**的 pair。`accept` 由调用方说「这一对在这张
 * 列表里算不算数」(聊天模式要求两边都是聊天、编程模式要求同一个目录),这里
 * 只做两件通用的事:两张卡片都在、同一对只收一次。
 */
function pairBuilds(
  byId: ReadonlyMap<string, SidebarCard>,
  pairs: ReadonlyMap<string, SidebarPair> | undefined,
  accept: (primary: SidebarCard, other: SidebarCard) => boolean,
): Map<string, PairBuild> {
  const out = new Map<string, PairBuild>()
  if (!pairs) return out
  const seen = new Set<string>()
  for (const pair of pairs.values()) {
    if (seen.has(pair.refId)) continue
    seen.add(pair.refId)
    const primary = byId.get(pair.ids[0])
    const other = byId.get(pair.ids[1])
    if (!primary || !other || !accept(primary, other)) continue
    // 一条会话同时出现在两处时(同一对开在两条叶里)只折第一处;另一处照常单列。
    if (out.has(primary.id) || out.has(other.id)) continue
    out.set(primary.id, { pair, primary, other })
  }
  return out
}

/** 已被某个合并项带走的「第二格」id —— 迭代到它时不再单列。 */
function pairOtherIds(builds: ReadonlyMap<string, PairBuild>): Set<string> {
  const ids = new Set<string>()
  for (const build of builds.values()) ids.add(build.other.id)
  return ids
}

/** 这一行里装着哪几条会话(合并项两条,别的行一条)。 */
export function rowMembersOf(row: SidebarRow): readonly string[] {
  return row.pair ? [row.card.id, row.pair.other.id] : [row.card.id]
}

/** 这一行是不是**代表**这条会话(选中 / 改名 / 菜单 / 粘住都按它判)。 */
export function rowContainsSession(row: SidebarRow, sessionId: string | null | undefined): boolean {
  if (!sessionId) return false
  return row.id === sessionId || rowMembersOf(row).includes(sessionId)
}

/** 合并项那一行;活动时刻取两条里较新的,置顶取两边任一。 */
function pairRowOf(build: PairBuild): SidebarRow {
  const pinned = build.primary.pinned || build.other.pinned
  return {
    id: build.pair.refId,
    card: pinned === build.primary.pinned ? build.primary : { ...build.primary, pinned },
    at: Math.max(activityOf(build.primary), activityOf(build.other)),
    light: null,
    pair: { refId: build.pair.refId, other: build.other },
  }
}

/** 合并项在筛选里按**两边任一**标题命中。 */
function rowMatches(row: SidebarRow, query: string): boolean {
  return row.pair ? matchesQuery(row.card.title, query) || matchesQuery(row.pair.other.title, query) : matchesQuery(row.card.title, query)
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
  options: {
    readonly spaceId: string
    readonly now: number
    readonly query: string
    /** 「哪几条会话此刻并着」(`content/session-pairs` 从拼贴台读出来)。 */
    readonly pairs?: ReadonlyMap<string, SidebarPair>
  },
): ChatSection[] {
  const all = [...cards]
  const byId = new Map(all.map((card) => [card.id, card]))
  const builds = pairBuilds(
    byId,
    options.pairs,
    (primary, other) =>
      sidebarModeOf(primary) === 'chat'
      && sidebarModeOf(other) === 'chat'
      && visibleIn(primary, options.spaceId)
      && visibleIn(other, options.spaceId),
  )
  const others = pairOtherIds(builds)
  const buckets: Record<ChatSectionId, SidebarRow[]> = { pinned: [], today: [], yesterday: [], earlier: [] }
  for (const card of all) {
    if (others.has(card.id)) continue
    const build = builds.get(card.id)
    if (build) {
      const row = pairRowOf(build)
      if (!rowMatches(row, options.query)) continue
      if (row.card.pinned) {
        buckets.pinned.push(row)
        continue
      }
      const days = dayDistance(row.at, options.now)
      buckets[days <= 0 ? 'today' : days === 1 ? 'yesterday' : 'earlier'].push(row)
      continue
    }
    if (sidebarModeOf(card) !== 'chat' || !visibleIn(card, options.spaceId)) continue
    if (!matchesQuery(card.title, options.query)) continue
    const row: SidebarRow = { id: card.id, card, at: activityOf(card), light: null }
    if (card.pinned) {
      buckets.pinned.push(row)
      continue
    }
    const days = dayDistance(activityOf(card), options.now)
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

export function threadLights(threads: ReadonlyMap<string, ReadonlyMap<string, SidebarThreadRow>>): ReadonlyMap<string, ProjectLight> {
  const lights = new Map<string, ProjectLight>()
  for (const [id, rows] of threads) {
    const light = projectLight(statusesOf(rows))
    if (light !== null) lights.set(id, light)
  }
  return lights
}

/**
 * 编程模式最上面那一节「项目」:这个空间里每个没归档的项目一行(不看它的工作目录在不在清单上 —— 项目不进目录组,
 * 清单管不着它),置顶的在最上,其余按最近活动排;项目的活动算上它的线程(线程没有自己的行,它们的动静落在项目
 * 那一行上)。筛选按标题。
 */
export function projectRows(
  cards: Iterable<SidebarCard>,
  options: {
    readonly spaceId: string
    readonly query: string
    readonly threads: ReadonlyMap<string, ReadonlyMap<string, SidebarThreadRow>>
  },
): SidebarRow[] {
  const all = [...cards]
  const threadAt = new Map<string, number>()
  for (const card of all) {
    if (card.parentId === null || card.archived) continue
    threadAt.set(card.parentId, Math.max(threadAt.get(card.parentId) ?? 0, card.updatedAt))
  }
  const rows: SidebarRow[] = []
  for (const card of all) {
    if (card.kind !== 'project' || sidebarModeOf(card) !== 'coding' || !visibleIn(card, options.spaceId)) continue
    if (!matchesQuery(card.title, options.query)) continue
    rows.push({
      id: card.id,
      card,
      at: Math.max(activityOf(card), threadAt.get(card.id) ?? 0),
      light: projectLight(statusesOf(options.threads.get(card.id))),
    })
  }
  return rows.sort(byPinnedThenActivity)
}

/**
 * 编程模式的目录组:`dirs` 是已经排好先后的目录(见 `orderDirs`),每个目录一组,组里只有普通编程会话(项目在
 * 上面那一节);没有会话的目录照样成组(组头的 + 常显,界面的事)。卡片的工作目录不在清单里(被移除隐藏的、或清单
 * 还没重拉到的)不出现。
 *
 * 筛选:目录路径挑得中就整组留着;否则只留标题挑得中的行,一行都不剩的组不出。
 */
export function codingGroups(
  cards: Iterable<SidebarCard>,
  dirs: readonly string[],
  options: {
    readonly spaceId: string
    readonly query: string
    readonly lights?: ReadonlyMap<string, ProjectLight>
    /** 「哪几条会话此刻并着」(`content/session-pairs` 从拼贴台读出来)。 */
    readonly pairs?: ReadonlyMap<string, SidebarPair>
  },
): DirGroup[] {
  const all = [...cards]
  const byId = new Map(all.map((card) => [card.id, card]))
  const listed = new Set(dirs)
  const builds = pairBuilds(
    byId,
    options.pairs,
    (primary, other) =>
      primary.kind === 'coding'
      && other.kind === 'coding'
      && sidebarModeOf(primary) === 'coding'
      && sidebarModeOf(other) === 'coding'
      && visibleIn(primary, options.spaceId)
      && visibleIn(other, options.spaceId)
      // 只有同一个目录里的两条才能折成一行:跨目录合并会让其中一条凭空换组。
      && primary.workdir !== null
      && primary.workdir === other.workdir
      && listed.has(primary.workdir),
  )
  const others = pairOtherIds(builds)
  const rowsByDir = new Map<string, SidebarRow[]>()
  for (const card of all) {
    if (others.has(card.id)) continue
    const build = builds.get(card.id)
    if (build) {
      const row = pairRowOf(build)
      const dir = row.card.workdir
      if (dir === null) continue
      const rows = rowsByDir.get(dir) ?? []
      rows.push(row)
      rowsByDir.set(dir, rows)
      continue
    }
    if (card.kind !== 'coding' || sidebarModeOf(card) !== 'coding' || !visibleIn(card, options.spaceId)) continue
    if (card.workdir === null || !listed.has(card.workdir)) continue
    const rows = rowsByDir.get(card.workdir) ?? []
    rows.push({ id: card.id, card, at: activityOf(card), light: options.lights?.get(card.id) ?? null })
    rowsByDir.set(card.workdir, rows)
  }
  const groups: DirGroup[] = []
  for (const dir of dirs) {
    let rows = (rowsByDir.get(dir) ?? []).sort(byPinnedThenActivity)
    if (options.query.trim() && !matchesQuery(dir, options.query)) {
      rows = rows.filter((row) => rowMatches(row, options.query))
      if (rows.length === 0) continue
    }
    groups.push({ dir, rows })
  }
  return groups
}

export type CodingOrder = 'dir' | 'activity'
export const CODING_ORDERS: readonly CodingOrder[] = ['dir', 'activity']

export function codingRecentRows(
  cards: Iterable<SidebarCard>,
  dirs: readonly string[],
  options: {
    readonly spaceId: string
    readonly query: string
    readonly threads: ReadonlyMap<string, ReadonlyMap<string, SidebarThreadRow>>
    readonly lights?: ReadonlyMap<string, ProjectLight>
    readonly pairs?: ReadonlyMap<string, SidebarPair>
  },
): SidebarRow[] {
  const all = [...cards]
  const listed = new Set(dirs)
  const accepts = (card: SidebarCard) =>
    card.kind === 'coding'
    && sidebarModeOf(card) === 'coding'
    && visibleIn(card, options.spaceId)
    && card.workdir !== null
    && listed.has(card.workdir)
  const builds = pairBuilds(new Map(all.map((card) => [card.id, card])), options.pairs, (primary, other) => accepts(primary) && accepts(other))
  const others = pairOtherIds(builds)
  const sessions = all
    .filter((card) => accepts(card) && !others.has(card.id))
    .map((card): SidebarRow => {
      const build = builds.get(card.id)
      return build ? pairRowOf(build) : { id: card.id, card, at: activityOf(card), light: options.lights?.get(card.id) ?? null }
    })
    .filter((row) => rowMatches(row, options.query) || matchesQuery(row.card.workdir, options.query) || (row.pair !== undefined && matchesQuery(row.pair.other.workdir, options.query)))
  return [...projectRows(all, options), ...sessions].sort(byPinnedThenActivity)
}

export type AutomationSection =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'rows'; readonly rows: readonly SidebarRow[] }

export const NO_AUTOMATION_SECTION: AutomationSection = { kind: 'hidden' }

export function automationSection(
  cards: ReadonlyMap<string, SidebarCard>,
  automations: readonly Pick<AutomationView, 'sessionId' | 'nextAt'>[],
  options: { readonly spaceId: string; readonly query: string },
): AutomationSection {
  const rows = automations.flatMap((automation): SidebarRow[] => {
    const card = cards.get(automation.sessionId)
    if (!card || !visibleIn(card, options.spaceId)) return []
    return [{ id: card.id, card, at: automation.nextAt ?? Number.POSITIVE_INFINITY, light: null }]
  })
  const searching = options.query.trim() !== ''
  if (rows.length === 0) return searching ? NO_AUTOMATION_SECTION : { kind: 'empty' }
  const shown = rows.filter((row) => matchesQuery(row.card.title, options.query))
  if (shown.length === 0) return NO_AUTOMATION_SECTION
  return { kind: 'rows', rows: shown.sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1)) }
}

export function withoutAutomations(cards: ReadonlyMap<string, SidebarCard>, automations: readonly Pick<AutomationView, 'sessionId'>[]): ReadonlyMap<string, SidebarCard> {
  if (!automations.some((one) => cards.has(one.sessionId))) return cards
  const rest = new Map(cards)
  for (const one of automations) rest.delete(one.sessionId)
  return rest
}

export function withoutAutomationDirs(
  dirs: readonly SidebarDir[],
  cards: ReadonlyMap<string, SidebarCard>,
  automations: readonly Pick<AutomationView, 'sessionId'>[],
): readonly SidebarDir[] {
  const automated = new Set(automations.map((one) => cards.get(one.sessionId)?.workdir))
  const used = new Set([...withoutAutomations(cards, automations).values()].flatMap((card) => (card.archived || card.parentId !== null ? [] : [card.workdir])))
  return dirs.filter((dir) => dir.addedAt !== null || !automated.has(dir.path) || used.has(dir.path))
}

export function latestRowOf(rows: readonly SidebarRow[]): SidebarRow | null {
  let latest: SidebarRow | null = null
  for (const row of rows) if (latest === null || row.at > latest.at) latest = row
  return latest
}

/**
 * 编程模式「新会话」那张菜单里目录的先后:**按最近用过排**(样例页)—— 这个目录里最近一条普通编程会话的活动,
 * 没有会话的按它进清单 / 最近活动的时刻;同一时刻按路径。只排清单上的目录。
 */
export function newSessionDirOf(
  lastOpen: SidebarCard | undefined,
  dirOrder: readonly string[],
): string | null {
  return lastOpen?.workdir ?? dirOrder[0] ?? null
}

export function dirsByRecentUse(
  dirs: readonly SidebarDir[],
  cards: Iterable<SidebarCard>,
): string[] {
  const used = new Map<string, number>()
  for (const card of cards) {
    if (card.kind !== 'coding' || card.parentId !== null || card.archived || card.workdir === null) continue
    used.set(card.workdir, Math.max(used.get(card.workdir) ?? 0, activityOf(card)))
  }
  const recency = (dir: SidebarDir) => Math.max(used.get(dir.path) ?? 0, dir.activeAt || 0, dir.addedAt ?? 0)
  return [...dirs]
    .sort((a, b) => recency(b) - recency(a) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((dir) => dir.path)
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

/** 树上一个节点(节头 / 会话行)。 */
export type SidebarNode =
  | { readonly kind: 'head'; readonly id: string }
  | { readonly kind: 'row'; readonly id: string; readonly head: string }
  | { readonly kind: 'more'; readonly id: string; readonly head: string }
  | { readonly kind: 'new-automation'; readonly id: string; readonly head: string }

/**
 * 节头的身份:聊天节是 `chat:<节>`,编程模式的项目那一节是 `coding:projects`,目录组是 `dir:<路径>`(也是收起记忆的键)。
 */
export const chatHeadId = (id: ChatSectionId) => `chat:${id}`
export const PROJECTS_HEAD_ID = 'coding:projects'
export const RECENT_LIST_ID = 'coding:recent'
export const dirHeadId = (dir: string) => `dir:${dir}`
/** 一个节点身份是不是节头(会话 id 不带这三种前缀,「显示更多」行是 `more:` 开头)。 */
export const AUTOMATIONS_HEAD_ID = 'automations'
export const NEW_AUTOMATION_NODE_ID = 'new:automation'
export const isHeadId = (id: string) => id.startsWith('chat:') || id.startsWith('dir:') || id === PROJECTS_HEAD_ID || id === AUTOMATIONS_HEAD_ID

/**
 * **一节展开时先摊几行**(2026-11-14 用户:「展开就是展示一个固定的条数,不是要展示所有」)。
 * 一个目录里堆了几十条会话时,整组铺满屏幕会把别的组顶出去;先摊一批,「显示更多」每次再多摊这么多。
 */
export const SECTION_ROWS = 8
export const RECENT_ROWS = 40

export function rowCapOf(head: string, more: number): number {
  return (head === RECENT_LIST_ID ? RECENT_ROWS : SECTION_ROWS) * (1 + more)
}

/**
 * 一节此刻摊哪几行、怎么摊。
 *
 * **展开**:前 `cap` 行(`cap` = `SECTION_ROWS` ×(1 + 「显示更多」点过几次));还有剩下的就画一行「显示更多」。
 * **收起**:默认**一行都不摊**,只摊两类:
 *  ① `kept` 里那几条 —— **粘住**的:折叠那一刻正在跑的(快照),加上收起期间跑起来的、新建的。跑完了、
 *     说上话了、不再是「新的」了都**不撤**,直到用户下一次收 / 展这一节才重算(2026-11-14:「它的行为不要
 *     改变,除非用户再次触发展开和收缩」);
 *  ② `selected` 那一条 —— 聊天区**此刻打开的那条**(2026-11-14:「我正在选中的,如果收缩了,它也是要能够
 *     看到的」)。它不粘、跟着选中走:选到哪条这一节就摊哪条 —— 这是**看哪条**这件事的直答,没有快照可言。
 * `kept` 那两格状态由调用方(`sidebar-store` 的 `kept` / `collapsedAt`)持有,这里只算。
 */
export interface SectionWindow {
  /** 展开时摊几行(`显示更多` 往上加)。 */
  readonly cap: number
  /** 收起时粘住的那几条(只在收 / 展那一刻重算)。 */
  readonly kept: ReadonlySet<string>
  /** 聊天区此刻打开的那条(它在这一节里就摊着;跟着选中走)。 */
  readonly selected?: string | null
}

const EMPTY_ROWS: readonly SidebarRow[] = []
const NOTHING_KEPT: ReadonlySet<string> = new Set()
const DEFAULT_WINDOW: SectionWindow = { cap: SECTION_ROWS, kept: NOTHING_KEPT }

/** 「显示更多」那一行的节点身份(它不是会话,也不进任何一组的会话行集)。 */
export const moreId = (head: string) => `more:${head}`

/** 一节此刻摊在屏上的行(判词见 `SectionWindow`)。 */
export function shownRows(rows: readonly SidebarRow[], collapsed: boolean, window: SectionWindow = DEFAULT_WINDOW): readonly SidebarRow[] {
  if (collapsed) {
    const { kept, selected } = window
    if (kept.size === 0 && !selected) return EMPTY_ROWS
    return rows.filter((row) =>
      rowContainsSession(row, selected)
      || [...kept].some((id) => rowContainsSession(row, id)),
    )
  }
  return rows.length > window.cap ? rows.slice(0, window.cap) : rows
}

/**
 * 一种模式此刻看得见的节点,自上而下。键盘走的就是这一串。
 *
 * 收起:节头 + `shownRows` 粘住的那几条。展开:节头 + 前 `cap` 行;被截断时**再加一行「显示更多」**
 * (`kind: 'more'`,键盘能走到、↵ 加载下一批)。
 */
export function visibleNodes(
  mode: SidebarMode,
  chat: readonly ChatSection[],
  projects: readonly SidebarRow[],
  coding: readonly DirGroup[],
  automations: AutomationSection,
  collapsed: Readonly<Record<string, true>>,
  windowOf: (head: string) => SectionWindow = () => DEFAULT_WINDOW,
  recent: readonly SidebarRow[] = [],
): SidebarNode[] {
  const out: SidebarNode[] = []
  const section = (head: string, rows: readonly SidebarRow[]) => {
    out.push({ kind: 'head', id: head })
    const closed = Boolean(collapsed[head])
    const window = windowOf(head)
    const shown = shownRows(rows, closed, window)
    for (const row of shown) out.push({ kind: 'row', id: row.id, head })
    if (!closed && shown.length < rows.length) out.push({ kind: 'more', id: moreId(head), head })
  }
  if (automations.kind === 'rows') section(AUTOMATIONS_HEAD_ID, automations.rows)
  else if (automations.kind === 'empty') {
    out.push({ kind: 'head', id: AUTOMATIONS_HEAD_ID })
    if (!collapsed[AUTOMATIONS_HEAD_ID]) out.push({ kind: 'new-automation', id: NEW_AUTOMATION_NODE_ID, head: AUTOMATIONS_HEAD_ID })
  }
  if (mode === 'chat') {
    for (const one of chat) section(chatHeadId(one.id), one.rows)
    return out
  }
  if (projects.length > 0) section(PROJECTS_HEAD_ID, projects)
  const shownRecent = shownRows(recent, false, windowOf(RECENT_LIST_ID))
  for (const row of shownRecent) out.push({ kind: 'row', id: row.id, head: RECENT_LIST_ID })
  if (shownRecent.length < recent.length) out.push({ kind: 'more', id: moreId(RECENT_LIST_ID), head: RECENT_LIST_ID })
  for (const group of coding) section(dirHeadId(group.dir), group.rows)
  return out
}
