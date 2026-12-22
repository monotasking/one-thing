import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { FolderPlus, MessageSquare, PanelsTopLeft, Pin, Plus, SquarePen, Terminal, type LucideIcon } from '../../components/icons'
import { sessionRefOf } from '../../content/session-ref'
import { sessionGroupIdsOfRowId, sessionPairRefOfRowId, sessionSplitIdsOfRowId } from '../../content/session-pairs'
import { openSessionGroup } from '../../content/session-open'
import { unmergeSessionGroup, useSessionGroups } from '../../content/session-groups'
import { PAIR_JOIN } from '../../content/kinds/pair-ref'
import { hoverSessionRow, leaveSessionRow } from '../../data/chat-prefetch'
import { refreshSessionStatuses, usePresenceOf, useSessionStatus } from '../../data/session-status'
import { SessionPreview } from './SessionPreview'
import type { SessionSidebarBackend, SidebarCard } from '../../data/sessions-sidebar'
import { FocusScope } from '../../focus/FocusScope'
import { useFocusScopeActive } from '../../focus/useFocusScope'
import { useT, type MessageKey, type TFn } from '../../i18n'
import { sessionTitleOf } from './session-title'
import { currentKeymapPlatform, useKeymapState } from '../../keymap/store'
import { effectiveCombos, formatCombo } from '../../keymap/transitions'
import type { CommandId } from '../../keymap/types'
import { canRunClientActions } from '../../platform/host'
import { perfMark } from '../../services/perf'
import { IconButton } from '../../ui/IconButton'
import { Kbd } from '../../ui/Kbd'
import { Menu, MenuItem, MenuNote, MenuSection, MenuSeparator } from '../../ui/Menu'
import { useContentDrag } from '../../workbench/useContentDrag'
import type { ContentRef } from '../../workbench/kinds'
import { useCurrentSpaceId } from '../../workspace/current'
import { exposeIntentOf, stepRowIndex } from '../keys'
import {
  chatHeadId,
  chatSections,
  codingGroups,
  dirHeadId,
  dirHeadOf,
  dirsByRecentUse,
  isHeadId,
  latestRowOf,
  orderDirs,
  projectRows,
  threadLights,
  PROJECTS_HEAD_ID,
  rowContainsSession,
  rowMembersOf,
  rowTimeLabel,
  SECTION_ROWS,
  newSessionDirOf,
  shownRows,
  sidebarModeOf,
  visibleNodes,
  type ChatSection,
  type ChatSectionId,
  type DirGroup,
  type ProjectLight,
  type SidebarMode,
  type SectionWindow,
  type SidebarNode,
  type SidebarPair,
  type SidebarRow,
} from '../sidebar-model'
import { useSessionSidebarUi } from '../sidebar-store'
import { useExposeStore } from '../store'
import { CodingDirDialog } from './CodingDirDialog'
import { DirPreview } from './DirPreview'
import { NavFilter, NavRow } from './NavRows'
import { AutoFocusSearch, ListErrorLine } from './Overview'
import { usePreviewHover } from './preview-hover'
import { SectionHead } from './SectionHead'
import { SessionActionsMenu } from './SessionActionsMenu'
import { SessionModeTabs } from './SessionModeTabs'
import { SessionRow } from './SessionRow'
import { createSidebarActions } from './session-sidebar-actions'
import { useWarmHiddenList } from './session-sidebar-warm-list'
import { formatRelativeTime } from './session-time'
import tree from './SessionTree.module.css'
import s from './SessionSidebar.module.css'

/**
 * **新会话列表**(S4-b 笔 5;交接 U54 ⑥ / U58 / **U60**,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §5,
 * 样例页 `docs/ui-proposals-2026-10-25.html` 方案一)。开关 `ONETHING_BACKEND_NEXT=1` 时会话总览这块瓦画它,
 * 关着时照旧是旧的那棵树(选择在 `ExposeView`,判据只在数据层的 `sessionSidebar()`)。
 *
 * 一层分组:红绿灯右边一枚「聊天 / 编程」图标分段钮(`SessionModeTabs`,常态坐在檐上);列表顶上几行**功能行**——
 * 「新会话 ⌘N」(聊天模式叫「新聊天」;编程模式点它先问放在哪个目录,下面还能在某个目录开项目)、「添加工作目录」
 * (只在编程模式、而且这台客户端开得出系统选目录框时)、「搜索 ⌘F」(点了原地变成输入框);再下面是那一种模式的
 * 列表 —— 聊天按日期分节;编程最上面一节「项目」(一个项目一行,不进目录组),下面按工作目录分组,组里只有普通
 * 编程会话(分组与排序全在 `sidebar-model.ts` 的纯函数里)。行高 28、行与行之间零间隙(`--sidebar-row-h` /
 * `--sidebar-row-gap`,在这块面的根上把旧树那几格改写成它们)。
 * 行、节头、动作表、改名框、导航行、错误行都是旧树那几件(`SessionRow` / `SectionHead` / `SessionActionsMenu` /
 * `SessionRename` / `NavRow` / `ListErrorLine`),新列表只在它们身上加了几格可选参数,不另起一套。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 *  ① 生命周期:随会话总览这块瓦挂载(左架子 / 浮窗 / 舞台同一件,`ExposeView` 是唯一入口);挂上就叫数据层起
 *     (幂等)并盯当前空间。**两种模式的列表都常驻**,切模式只翻显隐(`content-visibility: hidden`),
 *     所以切换当帧、各自的滚动位置留着;卸载只在这块瓦关掉时。
 *  ② UI 生命状态:首载(第一页还没回来,一行「正在读会话…」)/ 有了第一页就上屏、其余页空闲时补(行集增长
 *     不触发滚动)/ 空(聊天:还没有聊天;编程:没有项目也没有目录;没有项目时「项目」那一节整节不出;空目录组
 *     只有组头、组头的 + 常显)/ 筛选没中 / 错误(手上有卡片时是列表上方一行
 *     并存的读数,一张都没有时是整块的「没连上」)/ 超量(600 多张卡:行是 `memo` 的、每格 prop 都稳,
 *     行本身 `content-visibility: auto`,门量过切模式与滚动)。
 *  ③ UI 交互状态:行 rest / hover(CSS)/ 选中(= 聊天区在看的那一条,线程算它的项目)/ 键盘位(柔光环,只在
 *     用键盘走过之后亮)/ 菜单开着(⋯ 常显)/ 改名中;项目行悬停出完整工作目录;节头 rest / hover / 收起(▸ 常显);
 *     目录组头的箭头紧跟名字(收起常显朝右、展开悬停才出朝下),悬停出 +(空组常显)与完整路径,动作表走右键 /
 *     ⇧F10;功能行 rest / hover / 「新会话」的菜单开着 / 搜索行开着(输入框)。写动作的结局:成了就地改那一格
 *     (数据层),没成弹一条通知(`session-sidebar-actions.ts`)。
 *     **一节的行数有上限**(2026-11-14 用户):展开只摊固定的条数(`SECTION_ROWS`),剩下的从末尾那一行
 *     「显示更多」按批加载;收起默认**一条都不摊**,只摊「收起那一刻在跑的」与「收起期间新建 / 跑起来的」
 *     那几条(粘住:跑完、说完都不撤,直到下次收展)—— 判词全在 `sidebar-model` 的 `SectionWindow`。
 */

/** 聊天节的名字(节头不带计数)。 */
const CHAT_SECTION_LABEL: Readonly<Record<ChatSectionId, MessageKey>> = {
  pinned: 'expose.sectionPinned',
  today: 'expose.sectionToday',
  yesterday: 'expose.sectionYesterday',
  earlier: 'sessionSidebar.sectionEarlier',
}

/** 行首字形:聊天是最弱那一档的气泡;编程会话是提示符,置顶了换成一枚图钉(深一档);项目是一块面板(样例页)。 */
const CHAT_MARK = { icon: MessageSquare, tone: 'faint' } as const
const CODING_MARK = { icon: Terminal, tone: 'faint' } as const
const PINNED_MARK = { icon: Pin, tone: 'strong' } as const

const LIGHT_TONE: Readonly<Record<ProjectLight, 'warn' | 'bad'>> = { attention: 'warn', failed: 'warn' }
const LIGHT_LABEL: Readonly<Record<ProjectLight, MessageKey>> = {
  attention: 'sessionSidebar.lightAttention',
  failed: 'sessionSidebar.lightFailed',
}

const noop = () => undefined

/** 收起但一条都不粘的节(空集,身份恒定 —— 别每帧新造一个)。 */
const NO_ROWS_KEPT: ReadonlySet<string> = new Set()

const nodeOrderKey = (nodes: readonly SidebarNode[]) => nodes.map((node) => node.id).join('\u0000')

/** 功能行行尾那一小格:这条命令此刻真绑着的键(用户改过绑就跟着变;解绑了就不画 —— 画一个按不出来的键是在说谎)。 */
function useComboHint(command: CommandId) {
  const keymap = useKeymapState()
  const combo = effectiveCombos(keymap, command)[0] ?? null
  if (!combo) return undefined
  return (
    <Kbd look="plain" className={s.hint}>
      {formatCombo(combo, currentKeymapPlatform()).join('')}
    </Kbd>
  )
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

/** 树上一个节点的 DOM id(节头与行各用旧那两件的 id 拼法)。 */
function domIdOf(node: SidebarNode): string {
  if (node.kind === 'head') return `expose-section-${node.id}`
  return node.kind === 'more' ? `expose-more-${node.id.slice('more:'.length)}` : `expose-row-${node.id}`
}

const titleOf = (card: SidebarCard, t: TFn) => sessionTitleOf(card, t)

/**
 * 行 id → 这一行代表的那条会话。合并项的行 id 是两格标签的 refId,而菜单 / 置顶 /
 * 改名都只对一条会话说话 —— 统一落在左格(与卡片的 `refId` 同一序,判词在
 * `content/session-pairs`)。
 */
function primarySessionIdOf(rowId: string): string {
  return sessionGroupIdsOfRowId(rowId)?.[0] ?? rowId
}

type MenuState =
  | { readonly kind: 'row'; readonly id: string; readonly x: number; readonly y: number }
  | { readonly kind: 'dir'; readonly dir: string; readonly x: number; readonly y: number }

type DialogState = { readonly kind: 'move'; readonly id: string } | null

export function SessionSidebar({ backend }: { backend: SessionSidebarBackend }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const chatTreeRef = useRef<HTMLDivElement>(null)
  const codingTreeRef = useRef<HTMLDivElement>(null)

  useEffect(() => backend.start(), [backend])
  useEffect(() => backend.watchSpace(spaceId), [backend, spaceId])

  const phase = useStore(backend.store, (st) => st.phase)
  const complete = useStore(backend.store, (st) => st.complete)
  const error = useStore(backend.store, (st) => st.error)
  const cards = useStore(backend.store, (st) => st.cards)
  /*
   * **首屏先把状态问一次**(2026-10-27)。列表摊开之后各行的光弧 / 徽章才有东西可画 ——
   * 不先问,第一帧全是安静的,直到某条会话恰好记了一条 `run/*`。
   * 只问**屏幕上这批**(最多 200 条,`refreshSessionStatuses` 自己封顶):状态是装饰,
   * 不值得为它在冷载时发一轮全量请求。
   */
  const cardIdsKey = useMemo(() => [...cards.keys()].join('\u0000'), [cards])
  useEffect(() => {
    if (!cardIdsKey) return
    void refreshSessionStatuses(cardIdsKey.split('\u0000'))
  }, [cardIdsKey])
  const dirs = useStore(backend.store, (st) => st.dirs)
  const threads = useStore(backend.store, (st) => st.threads)
  const lights = useStore(backend.store, useShallow((st) => threadLights(st.threads)))

  const mode = useSessionSidebarUi((st) => st.mode)
  const query = useSessionSidebarUi((st) => st.query)
  const searching = useSessionSidebarUi((st) => st.searching)
  const collapsed = useSessionSidebarUi((st) => st.collapsed)
  const renamingId = useSessionSidebarUi((st) => st.renamingId)
  const activeId = useSessionSidebarUi((st) => st.activeId)
  const focusVisible = useSessionSidebarUi((st) => st.focusVisible)
  const remembered = useSessionSidebarUi((st) => st.dirOrder[spaceId])
  const currentSessionId = useExposeStore((st) => st.currentSessionId)
  /*
   * **屏幕上此刻并着的两条会话**(分屏)。列表把这一对折成一行:一张卡片是左格,
   * 另一张跟在它后面;点这一行 = 切整格(判词在 `content/session-pairs`)。
   * 按成员 id 建表,是因为从两张卡片出发都要能问到「它跟谁并着」。
   */
  const sessionPairs = useSessionGroups()
  const pairsByMember = useMemo(() => {
    const map = new Map<string, SidebarPair>()
    for (const entry of sessionPairs) {
      const pair: SidebarPair = { refId: entry.refId, ids: entry.ids }
      map.set(entry.ids[0], pair)
      map.set(entry.ids[1], pair)
    }
    return map
  }, [sessionPairs])

  const actions = useMemo(() => createSidebarActions(backend), [backend])
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  /** 编程模式「新会话」那张菜单开着没有(它贴在那一行下面,锚是那一行的活矩形)。 */
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const newRowRef = useRef<HTMLButtonElement>(null)
  const newRowAnchor = useCallback(() => newRowRef.current?.getBoundingClientRect() ?? null, [])

  /* ── 投影(纯函数)────────────────────────────────────────────────── */

  // 「此刻」随投影取一次:同一屏里的行(节与行尾时间)不该因为渲染差了几毫秒落进不同的日子。
  const { now, chat } = useMemo(() => {
    const at = Date.now()
    return { now: at, chat: chatSections(cards.values(), { spaceId, now: at, query, pairs: pairsByMember }) }
  }, [cards, spaceId, query, pairsByMember])
  const listedDirs = dirs !== null && dirs.spaceId === spaceId ? dirs.items : null
  const dirOrder = useMemo(
    () => (listedDirs ? orderDirs(listedDirs, remembered, cards.values()) : []),
    [listedDirs, remembered, cards],
  )
  const projects = useMemo(() => projectRows(cards.values(), { spaceId, query, threads }), [cards, spaceId, query, threads])
  const coding = useMemo(
    () => codingGroups(cards.values(), dirOrder, { spaceId, query, lights, pairs: pairsByMember }),
    [cards, dirOrder, spaceId, query, lights, pairsByMember],
  )

  // 组的先后记在本机(`first-seen`)。拉齐了才记:第一次见到这个空间时按「进列表的时刻」排,半截卡片排不准。
  useEffect(() => {
    if (complete && listedDirs) useSessionSidebarUi.getState().rememberDirOrder(spaceId, dirOrder)
  }, [complete, listedDirs, spaceId, dirOrder])

  // 两种模式各记各的上次打开:聊天区换了会话就记到它那一种上(线程记到编程上)。
  useEffect(() => {
    if (!currentSessionId) return
    const card = cards.get(currentSessionId)
    if (!card) return
    const of: SidebarMode | null = card.parentId !== null ? 'coding' : sidebarModeOf(card)
    if (of) useSessionSidebarUi.getState().rememberOpen(of, currentSessionId)
  }, [currentSessionId, cards])

  /*
   * 选中 = 聊天区在看的那一条。
   *
   * **先看它自己在不在列表里**(2026-10-27,用户:「我在 bugfix 这个会话里,active 却
   * 落在另一个 item 上」)。原来这里无条件取 `parentId` —— 那条规矩来自「线程不进
   * 侧栏,所以选中它的项目」;但现在项目下的线程**就在列表里**(`start-electron` 那一组
   * 底下那几行),于是你在 bugfix 里打字、列表亮的却是父项目,而 bugfix 自己一声不响。
   *
   * 判据:**这条会话自己能上屏,就选它自己**;它不在(项目还没展开、或它被折叠起来)
   * 才退到父项目 —— 那时也确实是那个组在你眼前。
   */
  const selectedId = useMemo(() => {
    if (!currentSessionId) return null
    if (cards.has(currentSessionId)) return currentSessionId
    return cards.get(currentSessionId)?.parentId ?? currentSessionId
  }, [currentSessionId, cards])

  // 首屏读数(门读):第一次有行上屏、所有页拉齐。
  const firstRowsMarked = useRef(false)
  useEffect(() => {
    if (firstRowsMarked.current || phase !== 'ready' || cards.size === 0) return
    firstRowsMarked.current = true
    perfMark('session-sidebar:first-rows')
  }, [phase, cards])
  const completeMarked = useRef(false)
  useEffect(() => {
    if (completeMarked.current || !complete) return
    completeMarked.current = true
    perfMark('session-sidebar:all-pages')
  }, [complete])

  /* ── 键盘 ──────────────────────────────────────────────────────────── */

  /*
   * **正在活动的会话**(有一轮在跑 / 有授权卡在等你,出处是契约的 `SessionStatus`)。两个用处:
   *   ① 收起那一刻的快照 —— 收起时把这一节里在跑的那几条交给 store 粘住(见 `collapseHead`);
   *   ② 收起期间跑起来的也要粘住(见下面那段同步)。
   * 取成**一串排好序的 id**再折 Set:store 的比较是 `Object.is`,直接递 Set 每次都是新对象 = 列表整棵跟着
   * 重渲;串不变 = 一行都不重渲。
   */
  const liveKey = useSessionStatus((st) =>
    Object.entries(st.byId)
      .filter(([, status]) => status.running || status.pendingPermissions > 0)
      .map(([id]) => id)
      .sort()
      .join('\u0000'),
  )
  const live = useMemo(() => new Set(liveKey ? liveKey.split('\u0000') : []), [liveKey])

  /** 节头 → 这一节此刻的行(粘住那一套判据与「收起时拍快照」都要按节找行)。 */
  const rowsByHead = useMemo(() => {
    const map = new Map<string, readonly SidebarRow[]>()
    for (const section of chat) map.set(chatHeadId(section.id), section.rows)
    map.set(PROJECTS_HEAD_ID, projects)
    for (const group of coding) map.set(dirHeadId(group.dir), group.rows)
    return map
  }, [chat, projects, coding])

  const keptStore = useSessionSidebarUi((st) => st.kept)
  const collapsedAt = useSessionSidebarUi((st) => st.collapsedAt)
  const more = useSessionSidebarUi((st) => st.more)
  /** 一节的粘住集合(身份稳:store 里那份没换就是同一个 Set,节的 memo 才成立)。 */
  const keptSets = useMemo(() => {
    const map = new Map<string, ReadonlySet<string>>()
    for (const [head, ids] of Object.entries(keptStore)) map.set(head, new Set(ids))
    return map
  }, [keptStore])
  const keptOf = (head: string): ReadonlySet<string> => keptSets.get(head) ?? NO_ROWS_KEPT
  /** 展开时这一节摊几行。 */
  const capOf = (head: string) => SECTION_ROWS * (1 + (more[head] ?? 0))
  /**
   * 一节的窗口:展开摊几行 / 收起粘住哪几条 / 聊天区此刻打开的那条是谁。
   * 选中那格是**直答**(跟着 `selectedId` 走),不参与 `kept` 那套快照 —— 判词在 `SectionWindow`。
   */
  const windowOf = (head: string): SectionWindow => ({ cap: capOf(head), kept: keptOf(head), selected: selectedId })

  /*
   * ── 收 / 展这一节时粘住哪几条(2026-11-14)──────────────────────────────
   * 收起 = 拍一张快照:这一节里**此刻在跑的**那几条(the `live`)。收起之后这个集合只增不减
   * (新建的会话、跑起来的会话由下面那段同步往里加),跑完 / 说完 / 不再新了都不撤 ——
   * 直到用户下一次收 / 展,整组重算。
   */
  const runningIdsOf = useCallback(
    (head: string) =>
      (rowsByHead.get(head) ?? []).flatMap((row) => rowMembersOf(row).filter((id) => live.has(id))),
    [rowsByHead, live],
  )
  const expandHead = useCallback((head: string) => useSessionSidebarUi.getState().setCollapsed(head, false), [])
  const collapseHead = useCallback(
    (head: string) => useSessionSidebarUi.getState().setCollapsed(head, true, runningIdsOf(head)),
    [runningIdsOf],
  )
  const toggleHead = useCallback(
    (head: string) => (useSessionSidebarUi.getState().collapsed[head] ? expandHead(head) : collapseHead(head)),
    [expandHead, collapseHead],
  )
  /** 「显示更多」:这一节再多摊一批(`SECTION_ROWS` 行)。 */
  const loadMore = useCallback((head: string) => useSessionSidebarUi.getState().loadMore(head), [])

  /*
   * 收起期间**只往粘住集合里加**:跑起来的会话,以及收起之后才建出来的会话(`createdAt` 晚于收起那一刻)。
   * 加进来就不再撤 —— 这条纪律在 `SectionWindow` 的文件头上。写进 store 之后这一轮 effect 会让位
   * (`have` 里已经有了),不会自己激自己。
   */
  useEffect(() => {
    const ui = useSessionSidebarUi.getState()
    const add: Record<string, string[]> = {}
    const unknown: string[] = []
    for (const [head, rows] of rowsByHead) {
      if (!ui.collapsed[head]) continue
      /* 收着却没有「收起那一刻」(重启后从存档恢复的):先补基线,这一轮一条都不粘。 */
      const at = ui.collapsedAt[head]
      if (at === undefined) {
        unknown.push(head)
        continue
      }
      const have = new Set(ui.kept[head] ?? [])
      const ids = rows.flatMap((row) =>
        rowMembersOf(row).filter((id) => {
          if (have.has(id)) return false
          if (live.has(id)) return true
          // 合并项的第二格不在 `row.card` 上;两张卡片都在行里(判词在 `SidebarRow.pair`)。
          const card = id === row.card.id ? row.card : row.pair?.other
          return (card?.createdAt ?? 0) >= at
        }),
      )
      if (ids.length > 0) add[head] = ids
    }
    if (unknown.length > 0) ui.seedCollapsedAt(unknown)
    ui.keepInCollapsed(add)
  }, [rowsByHead, live, collapsed, keptStore, collapsedAt])

  const chatNodes = useMemo(
    () => visibleNodes('chat', chat, projects, coding, collapsed, windowOf),
    // `windowOf` 只读 `keptSets` / `more` / `selectedId` 三格,依赖列的就是它们。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, projects, coding, collapsed, keptSets, more, selectedId],
  )
  const codingNodes = useMemo(
    () => visibleNodes('coding', chat, projects, coding, collapsed, windowOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, projects, coding, collapsed, keptSets, more, selectedId],
  )
  const nodes = mode === 'chat' ? chatNodes : codingNodes
  const chatOrderKey = useMemo(() => nodeOrderKey(chatNodes), [chatNodes])
  const codingOrderKey = useMemo(() => nodeOrderKey(codingNodes), [codingNodes])
  const activeTree = mode === 'chat' ? chatTreeRef : codingTreeRef
  const keyboardActive = focusVisible && activeId !== null ? activeId : null
  const activeNode = keyboardActive === null ? null : (nodes.find((node) => node.id === keyboardActive) ?? null)

  // 键盘位换了才把它带进视野 —— 按 DOM id(字符串)订,不按节点对象:一条推送重算一次投影,节点对象就换一批,
  // 而行集变化绝不触发滚动(分页四条不变量的第四条)。
  const activeDomId = activeNode ? domIdOf(activeNode) : null
  useEffect(() => {
    if (activeDomId) document.getElementById(activeDomId)?.scrollIntoView({ block: 'nearest' })
  }, [activeDomId])

  const enterRow = useCallback((rowId: string) => {
    useSessionSidebarUi.getState().setActive(rowId, false)
    /*
     * **合并项那一行 = 切到整格分屏**,不是「进左格那一条」。那一格已经在树上
     * (`sessionPairRefOfRowId` 认得出来),所以这里挑其中一条会话走同一台
     * 召唤机:`enterSession` 会点亮**那一格标签**(两半一起在屏上),焦点也只
     * 落在它自己那半格,不会把另一条换掉。挑哪一条:当前会话就是这一对里的
     * 一条 → 保持它;否则从左格开始。
     */
    const splitIds = sessionSplitIdsOfRowId(rowId)
    if (splitIds) {
      openSessionGroup(splitIds)
      useSessionSidebarUi.getState().closePreviews()
      return
    }
    const ids = sessionGroupIdsOfRowId(rowId)
    const current = useExposeStore.getState().currentSessionId
    const target = ids ? (ids.includes(current) ? current : ids[0]) : rowId
    useExposeStore.getState().enterSession(target)
    /*
     * **一进另一条会话就把预览卡收掉**(2026-10-27,用户:「切换了一个会话,preview 还在」)。
     * 走全局信号而不是各行的 `active`:指针可能停在这一行没动,行自己察觉不到。
     */
    useSessionSidebarUi.getState().closePreviews()
  }, [])

  const restingTarget = useCallback(() => {
    const root = rootRef.current
    const renaming = root?.querySelector<HTMLInputElement>('[data-expose-rename]')
    if (renaming) return renaming
    if (useSessionSidebarUi.getState().focusVisible) {
      return useSessionSidebarUi.getState().mode === 'chat' ? chatTreeRef.current : codingTreeRef.current
    }
    if (!root) return null
    return root.querySelector<HTMLInputElement>('[data-expose-search]') ?? root.querySelector<HTMLButtonElement>('[data-testid="expose-search-row"]')
  }, [])

  const onEscape = useCallback(() => {
    const ui = useSessionSidebarUi.getState()
    if (ui.searching) {
      ui.closeSearch()
      return true
    }
    if (ui.query) {
      ui.setQuery('')
      return true
    }
    return false
  }, [])

  const openRowMenuAt = useCallback((id: string, point: { x: number; y: number }) => setMenu({ kind: 'row', id, ...point }), [])
  const openDirMenuAt = useCallback((dir: string, point: { x: number; y: number }) => setMenu({ kind: 'dir', dir, ...point }), [])

  // 聊天模式当场建;编程模式先问放在哪个目录(那一行下面一张菜单,⌘N 走同一口)。
  const dirOrderRef = useRef(dirOrder)
  dirOrderRef.current = dirOrder
  const onNew = useCallback(() => {
    const ui = useSessionSidebarUi.getState()
    if (ui.mode === 'chat') {
      void actions.newChat()
      return
    }
    const { cards: known } = backend.store.getState()
    const dir = newSessionDirOf(ui.lastOpen.coding ? known.get(ui.lastOpen.coding) : undefined, dirOrderRef.current)
    if (dir) void actions.newCodingIn(dir)
    else setNewMenuOpen(true)
  }, [actions, backend])

  const commands = useMemo(
    () => ({
      'content.new': onNew,
      // ⌘F = 搜索那一行原地变成输入框(焦点随之进去,判词在 `NavFilter` 那只组件上)。
      'view.find': () => useSessionSidebarUi.getState().openSearch(),
      'expose.pin': () => {
        const { activeId: id } = useSessionSidebarUi.getState()
        const card = id ? backend.store.getState().cards.get(primarySessionIdOf(id)) : undefined
        if (card && card.kind !== 'project') void actions.togglePin(card)
      },
    }),
    [actions, backend, onNew],
  )

  const onTreeKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || isTypingTarget(e.target)) return
    const treeEl = activeTree.current
    if (!treeEl || !(e.target instanceof Node) || !treeEl.contains(e.target)) return
    const ui = useSessionSidebarUi.getState()
    const index = activeNode ? nodes.indexOf(activeNode) : -1
    // 菜单键 / ⇧F10:键盘位那一行的动作表(与右键同一张),开在那一行的左下角。
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      if (!activeNode) return
      const rect = document.getElementById(domIdOf(activeNode))?.getBoundingClientRect()
      if (!rect) return
      const point = { x: Math.round(rect.left), y: Math.round(rect.bottom) }
      if (activeNode.kind === 'head') {
        if (activeNode.id.startsWith('dir:')) openDirMenuAt(activeNode.id.slice('dir:'.length), point)
      } else if (
        activeNode.kind === 'row'
        && backend.store.getState().cards.get(primarySessionIdOf(activeNode.id))?.kind !== 'project'
      ) {
        openRowMenuAt(primarySessionIdOf(activeNode.id), point)
      }
      e.preventDefault()
      return
    }
    const intent = exposeIntentOf(e.key)
    if (!intent) return
    const step = stepRowIndex(intent, index, nodes.length)
    if (step !== null) {
      e.preventDefault()
      const node = nodes[step]
      if (node) ui.setActive(node.id, true)
      return
    }
    if (!activeNode) return
    if (intent === 'expand' && activeNode.kind === 'head') {
      e.preventDefault()
      if (collapsed[activeNode.id]) expandHead(activeNode.id)
      else if (nodes[index + 1] && nodes[index + 1].kind !== 'head' && nodes[index + 1].kind !== 'more') {
        ui.setActive(nodes[index + 1].id, true)
      }
      return
    }
    if (intent === 'collapse') {
      e.preventDefault()
      if (activeNode.kind === 'head') collapseHead(activeNode.id)
      else ui.setActive(activeNode.head, true)
      return
    }
    if (intent === 'enter') {
      e.preventDefault()
      if (activeNode.kind === 'head') toggleHead(activeNode.id)
      // 「显示更多」那一行:↵ 再摊一批。
      else if (activeNode.kind === 'more') ui.loadMore(activeNode.head)
      else enterRow(activeNode.id)
    }
  }

  /* ── 行上的几只手(入参带 id、身份稳得住,行的 memo 才成立)────────────── */

  /*
   * 拖的是什么由**行身份**说:普通会话 = 那一条;合并项 = 那一格两格标签
   * (拖走 / 并到别处都作用在整格上)。`sessionPairRefOfRowId` 只认「两条会话
   * 并成的格子」,别的行 id 走原来的 `sessionRefOf`。
   */
  const dragRef = useRef<ContentRef | null>(null)
  const startSessionDrag = useContentDrag({ ref: () => dragRef.current })
  const onDragPointerDown = useCallback(
    (rowId: string, e: ReactPointerEvent<HTMLElement>) => {
      dragRef.current = sessionPairRefOfRowId(rowId) ?? sessionRefOf(sessionGroupIdsOfRowId(rowId)?.[0] ?? rowId)
      startSessionDrag(e)
    },
    [startSessionDrag],
  )
  const onToggleHead = useCallback(
    (headId: string) => {
      useSessionSidebarUi.getState().setActive(headId, false)
      toggleHead(headId)
    },
    [toggleHead],
  )
  const onRenameCommit = useCallback(
    (sessionId: string, title: string) => {
      useSessionSidebarUi.getState().stopRename()
      const card = backend.store.getState().cards.get(sessionId)
      if (card) void actions.rename(card, title)
    },
    [actions, backend],
  )
  const onRenameCancel = useCallback(() => useSessionSidebarUi.getState().stopRename(), [])
  const onTreePointerOver = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const row = (e.target as HTMLElement | null)?.closest?.('[data-session-id]')
    const sessionId = row?.getAttribute('data-session-id')
    if (sessionId) hoverSessionRow(sessionId)
    else leaveSessionRow()
  }, [])

  // 两半:`hands` 身份稳得住(只随语言、筛选词换),`flags` 随选中 / 键盘位 / 菜单 / 改名换 —— 节那一层拿 flags
  // 比出每一行的几个布尔再往下递,于是换一格选中只有新旧两行重渲。
  const rowHands = useMemo<RowHands>(
    () => ({
      t,
      query,
      projectMark: { icon: PanelsTopLeft, tone: 'strong', label: t('sessionSidebar.projectMark') },
      lights: {
        attention: { tone: LIGHT_TONE.attention, label: t(LIGHT_LABEL.attention) },
        failed: { tone: LIGHT_TONE.failed, label: t(LIGHT_LABEL.failed) },
      },
      onEnter: enterRow,
      onMenu: openRowMenuAt,
      onDragPointerDown,
      onRenameCommit,
      onRenameCancel,
    }),
    [t, query, enterRow, openRowMenuAt, onDragPointerDown, onRenameCommit, onRenameCancel],
  )
  const menuRowId = menu?.kind === 'row' ? menu.id : null
  /*
   * 节那一层是 `memo` 的,递给每一节的 flags 只带**落在这一节里**的那几个 id(别的节拿到的是 null),并按节缓存同一个对象:
   * 点一行换选中,只有新旧两行所在的那一两节重渲(时间串在节里现算,600 行全算一遍是白花的);切模式那一下一节都不重渲
   * (门量的是「切模式当帧」与「点下去第一帧」)。
   */
  const sectionOfRow = useMemo(() => {
    const map = new Map<string, string>()
    /* 合并项的两个成员 id 都指到同一节:选中 / 改名 / 菜单落在任意一半时,那一节的 flags 都不能落空。 */
    const put = (row: SidebarRow, head: string) => {
      for (const id of rowMembersOf(row)) map.set(id, head)
    }
    for (const section of chat) for (const row of section.rows) put(row, chatHeadId(section.id))
    for (const row of projects) map.set(row.id, PROJECTS_HEAD_ID)
    for (const group of coding) {
      const head = dirHeadId(group.dir)
      for (const row of group.rows) put(row, head)
    }
    return map
  }, [chat, projects, coding])
  const flagsCache = useRef(new Map<string, RowFlags>())
  const flagsFor = (head: string): RowFlags => {
    const scoped = (id: string | null) => (id !== null && sectionOfRow.get(id) === head ? id : null)
    const next: RowFlags = { now, selectedId: scoped(selectedId), activeId: scoped(keyboardActive), renamingId: scoped(renamingId), menuRowId: scoped(menuRowId) }
    const prev = flagsCache.current.get(head)
    if (
      prev
      && prev.now === next.now
      && prev.selectedId === next.selectedId
      && prev.activeId === next.activeId
      && prev.renamingId === next.renamingId
      && prev.menuRowId === next.menuRowId
    ) return prev
    flagsCache.current.set(head, next)
    return next
  }
  const onNewHere = useCallback((dir: string) => void actions.newCodingIn(dir), [actions])

  /* ── 菜单与对话框 ─────────────────────────────────────────────────── */

  const menuCard = menu?.kind === 'row' ? cards.get(menu.id) : undefined
  const menuPair = menuCard ? pairsByMember.get(menuCard.id) : undefined
  const moveCard = dialog?.kind === 'move' ? cards.get(dialog.id) : undefined
  const dialogDirs = useMemo(
    () => (moveCard ? dirOrder.filter((dir) => dir !== moveCard.workdir) : dirOrder),
    [dirOrder, moveCard],
  )
  // 「新会话」那张菜单里的目录:按最近用过排(样例页);下面「开项目」那一段只列最前面三个。
  const recentDirs = useMemo(
    () => (newMenuOpen && listedDirs ? dirsByRecentUse(listedDirs, cards.values()) : []),
    [newMenuOpen, listedDirs, cards],
  )

  const showAddDir = canRunClientActions()
  const listQuery = query.trim()
  const newHint = useComboHint('content.new')
  const findHint = useComboHint('view.find')

  return (
    <FocusScope scope="expose" rootRef={rootRef} restingTarget={restingTarget} onEscape={onEscape} commands={commands}>
      {({ scopeProps, activate }) => (
        /* eslint-disable-next-line jsx-a11y/no-static-element-interactions --
         * 方向键 / ↵ / ⇧F10 是树的**行内结构键**(不进任何表);挂在作用域根上是事件委托,不是把一个 div 变成
         * 控件 —— 焦点在里面那些真控件上(筛选行 / 树容器),与旧树 `ExposeView` 同判例。 */
        <div {...scopeProps} className={s.view} onKeyDown={onTreeKey} data-testid="session-sidebar" data-mode={mode} data-tip-land="right">
          <AutoFocusSearch />
          <SidebarRetract />
          {/*
            * **工具条**(2026-10-26 用户第三次拍板:「switch 必须放在右边」)。
            *
            * 上一版把 switch 推在右上角,右边没有任何东西与它成行,读起来像一个悬空的控件;
            * 再上一版推去左边对齐图标列,又变成「它为什么站在这儿」。
            * 这一版按他的要求留在右边,并在**同一行的左端**配了两颗「对整个列表的操作」
            * (搜索、新建)——一行里左右有呼应,功能行于是只剩「添加工作目录」这类**建东西**的行。
            */}
          <div className={s.toolbar} data-testid="session-toolbar">
            {/* 左端**留空**(2026-10-26 用户:「switch 左边我有其他东西要放」);这一行只放右端的模式开关。
              * 2026-11-28:后退 / 前进不在这一行,在**红绿灯那一行、sidebar 开关钮的左边**
              * (展开时在架子檐上,收起时在顶栏;判词在 `EdgeShelf.tsx` / `ShelfToggle.tsx`)。 */}
            <SessionModeTabs placement="inline" />
          </div>
          {/* 功能行:与会话行同形同高、图标落在同一条竖线上(样例页方案一)。 */}
          <div
            className={s.nav}
            data-testid="expose-nav"
            /*
             * **离开这一格就把膜收掉**(2026-10-27,用户:「鼠标都移走了,hover 为什么还在」)。
             * 落点在每行的 `onPointerEnter` 里报,清除必须挂在这一层 —— 行自己
             * `onPointerLeave` 在「行 → 行」之间移动时会先灭后亮,闪一下。
             */
            onPointerLeave={(e) => {
              e.currentTarget.querySelector<HTMLElement>('[data-nav-veil]')?.removeAttribute('data-on')
            }}
          >
            {/*
              **功能行也用同一块薄膜**(2026-10-27 用户:「New session / add working folder /
              search 这些按钮的 hover 也要跟 item 一样有薄膜动画」)。
              它们不在滚动树里,所以单独一块:同一套写法(绝对定位 + `translate3d`,
              行自己 `onPointerEnter` 报落点),只是基准是这一格。
            */}
            <div className={s.navVeil} data-nav-veil="" aria-hidden="true" />
            {mode === 'chat' ? (
              <NavRow icon={SquarePen} label={t('sessionSidebar.newChat')} hint={newHint} testId="expose-new-session" onClick={onNew} />
            ) : (
              <NavRow
                icon={SquarePen}
                label={t('sessionSidebar.newSession')}
                hint={newHint}
                testId="expose-new-coding-session"
                buttonRef={newRowRef}
                menuOpen={dirOrder.length === 0 ? newMenuOpen : undefined}
                onClick={onNew}
              />
            )}
            {mode === 'coding' && showAddDir && (
              <NavRow
                icon={FolderPlus}
                label={t('sessionSidebar.addDir')}
                testId="session-sidebar-add-dir"
                onClick={() => void actions.pickAndAddDir(spaceId)}
              />
            )}
            <NavFilter
              searching={searching}
              query={query}
              label={t('sessionSidebar.search')}
              hint={findHint}
              size="sm"
              placeholder={t(mode === 'chat' ? 'sessionSidebar.filterChat' : 'sessionSidebar.filterCoding')}
              onOpen={() => useSessionSidebarUi.getState().openSearch()}
              onQuery={(value) => useSessionSidebarUi.getState().setQuery(value)}
              onKeyDown={(e) => {
                const intent = exposeIntentOf(e.key)
                if (intent !== 'move-down' && intent !== 'move-up') return
                e.preventDefault()
                // ↓ 从筛选框进树:键盘位落在第一个节点,焦点由作用域的落点交给那棵树(键盘位亮着时落点就是它)。
                const first = nodes[0]
                if (!first) return
                useSessionSidebarUi.getState().setActive(first.id, true)
                activate('programmatic')
              }}
            />
          </div>
          {error && cards.size > 0 && <ListErrorLine error={error} />}
          <div className={s.lists}>
            <SidebarTree
              mode="chat"
              shown={mode === 'chat'}
              treeRef={chatTreeRef}
              orderKey={chatOrderKey}
              activeId={mode === 'chat' ? keyboardActive : null}
              onPointerOver={onTreePointerOver}
              label={t('sessionSidebar.modeChat')}
            >
              {chat.length > 0 ? (
                chat.map((section) => (
                  <ChatSectionView
                    key={section.id}
                    section={section}
                    collapsed={Boolean(collapsed[chatHeadId(section.id)])}
                    cap={capOf(chatHeadId(section.id))}
                    kept={keptOf(chatHeadId(section.id))}
                    selected={selectedId}
                    onLoadMore={loadMore}
                    headActive={keyboardActive === chatHeadId(section.id)}
                    onToggle={onToggleHead}
                    hands={rowHands}
                    flags={flagsFor(chatHeadId(section.id))}
                  />
                ))
              ) : (
                <ListState phase={phase} error={error} hasCards={cards.size > 0} empty={listQuery ? t('sessionSidebar.noMatchChat', { query: listQuery }) : t('sessionSidebar.emptyChat')} />
              )}
            </SidebarTree>
            <SidebarTree
              mode="coding"
              shown={mode === 'coding'}
              treeRef={codingTreeRef}
              orderKey={codingOrderKey}
              activeId={mode === 'coding' ? keyboardActive : null}
              onPointerOver={onTreePointerOver}
              label={t('sessionSidebar.modeCoding')}
            >
              {projects.length > 0 || coding.length > 0 ? (
                <>
                  {projects.length > 0 && (
                    <ProjectSectionView
                      rows={projects}
                      collapsed={Boolean(collapsed[PROJECTS_HEAD_ID])}
                      cap={capOf(PROJECTS_HEAD_ID)}
                      kept={keptOf(PROJECTS_HEAD_ID)}
                      selected={selectedId}
                      onLoadMore={loadMore}
                      headActive={keyboardActive === PROJECTS_HEAD_ID}
                      onToggle={onToggleHead}
                      hands={rowHands}
                      flags={flagsFor(PROJECTS_HEAD_ID)}
                    />
                  )}
                  {coding.map((group) => (
                    <DirGroupView
                      key={group.dir}
                      group={group}
                      collapsed={Boolean(collapsed[dirHeadId(group.dir)])}
                      cap={capOf(dirHeadId(group.dir))}
                      kept={keptOf(dirHeadId(group.dir))}
                      selected={selectedId}
                      onLoadMore={loadMore}
                      headActive={keyboardActive === dirHeadId(group.dir)}
                      menuOpen={menu?.kind === 'dir' && menu.dir === group.dir}
                      onToggle={onToggleHead}
                      onNewHere={onNewHere}
                      onMenu={openDirMenuAt}
                      hands={rowHands}
                      flags={flagsFor(dirHeadId(group.dir))}
                    />
                  ))}
                </>
              ) : (
                <ListState
                  phase={listedDirs === null && phase === 'ready' ? 'initial' : phase}
                  error={error}
                  hasCards={cards.size > 0}
                  empty={listQuery ? t('sessionSidebar.noMatchCoding', { query: listQuery }) : t('sessionSidebar.emptyCoding')}
                />
              )}
            </SidebarTree>
          </div>

          {menu?.kind === 'row' && menuCard && (
            <SessionActionsMenu
              sessionId={menuCard.id}
              title={titleOf(menuCard, t)}
              isPinned={menuCard.pinned}
              openState={null}
              x={menu.x}
              y={menu.y}
              onClose={() => setMenu(null)}
              actions={{
                togglePin: () => void actions.togglePin(menuCard),
                rename: () => useSessionSidebarUi.getState().startRename(menuCard.id),
                changeWorkdir: menuCard.kind === 'coding' ? () => setDialog({ kind: 'move', id: menuCard.id }) : undefined,
                archive: () => void actions.archive(menuCard),
                threadCount: threads.get(menuCard.id)?.size,
                remove: () => actions.remove(menuCard),
                unmerge: menuPair ? () => unmergeSessionGroup(menuPair.ids) : undefined,
              }}
            />
          )}
          {menu?.kind === 'dir' && (
            <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label={t('sessionSidebar.dirMenu')} minWidth="var(--expose-dir-menu-w)">
              <MenuNote mono>{menu.dir}</MenuNote>
              <MenuItem
                onClick={() => {
                  const { dir } = menu
                  setMenu(null)
                  void actions.newCodingIn(dir)
                }}
              >
                {t('sessionSidebar.newHere')}
              </MenuItem>
              <MenuItem
                onClick={() => {
                  const { dir } = menu
                  setMenu(null)
                  void actions.newProjectIn(dir)
                }}
              >
                {t('sessionSidebar.newProjectIn', { name: dirHeadOf(menu.dir).name })}
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                onClick={() => {
                  const { dir } = menu
                  setMenu(null)
                  void actions.removeDir(spaceId, dir)
                }}
              >
                {t('sessionSidebar.removeDir')}
              </MenuItem>
              <MenuNote>{t('sessionSidebar.removeDirNote')}</MenuNote>
            </Menu>
          )}
          {newMenuOpen && mode === 'coding' && (
            <NewSessionMenu
              anchor={newRowAnchor}
              dirs={recentDirs}
              canAddDir={showAddDir}
              onClose={() => setNewMenuOpen(false)}
              onNewIn={(dir) => {
                setNewMenuOpen(false)
                void actions.newCodingIn(dir)
              }}
              onProjectIn={(dir) => {
                setNewMenuOpen(false)
                void actions.newProjectIn(dir)
              }}
              onAddDir={() => {
                setNewMenuOpen(false)
                void actions.pickAndAddDir(spaceId)
              }}
            />
          )}
          <CodingDirDialog
            open={moveCard !== undefined}
            dirs={dialogDirs}
            sessionTitle={moveCard ? titleOf(moveCard, t) : undefined}
            onClose={() => setDialog(null)}
            onPick={async (path) => (moveCard ? actions.changeWorkdir(moveCard, path) : false)}
          />
        </div>
      )}
    </FocusScope>
  )
}

/**
 * **离开活动路径那一拍把筛选行收回**(与旧树 `ExposeView` 的 `ExposeRetract` 同一条,A6):收形不收词 —— 词还在时
 * 那一行自己说「筛选 · <词>」。装在渲染 null 的叶子里,活动态翻转只重渲它自己。
 */
function SidebarRetract() {
  const active = useFocusScopeActive()
  const was = useRef(active)
  useEffect(() => {
    const left = was.current && !active
    was.current = active
    if (left) useSessionSidebarUi.getState().closeSearch()
  }, [active])
  return null
}

/* ── 一种模式的那棵树 ──────────────────────────────────────────────────── */

/**
 * 一种模式的列表(滚动容器 + `role="tree"`)。两种都常驻:不在场的那一种 `content-visibility: hidden`
 * (不画、不进无障碍树、不收焦点、滚动位置留着),切模式就是翻这一格。
 */
function SidebarTree({
  mode,
  shown,
  treeRef,
  orderKey,
  activeId,
  label,
  onPointerOver,
  children,
}: {
  mode: SidebarMode
  shown: boolean
  treeRef: RefObject<HTMLDivElement | null>
  orderKey: string
  activeId: string | null
  label: string
  onPointerOver: (e: ReactPointerEvent<HTMLElement>) => void
  children: ReactNode
}) {
  const activeDom = activeId === null ? undefined : isHeadId(activeId) ? `expose-section-${activeId}` : `expose-row-${activeId}`
  const listRef = useRef<HTMLDivElement>(null)
  useWarmHiddenList(listRef, shown, orderKey)
  /*
   * ── 两块薄膜(2026-10-27)────────────────────────────────────────────────
   *  · `hoverVeil` 跟指针跑:一块 28px 高的底从上一行**滑**到下一行(160ms),
   *    而不是每行自己的 `:hover` 那样「一格一亮一格一灭」;
   *  · `activeVeil` 是选中那一块,换选中时**滑过去**(220ms) —— 它比 hover 慢一档,
   *    因为它是「落定」,不是「跟随」。
   *
   * 两者都只动 `transform`(合成层),不碰布局 —— 这一点是硬要求:列表这边刚刚
   * 因为重排卡过一次(切会话时 588ms 长任务),hover 动画不能再添一份布局开销。
   */
  const hoverVeil = useRef<HTMLDivElement>(null)
  /* 指针此刻压着哪一个 `role="treeitem"`(结构变了一下,膜要按它重新落位)。 */
  const lastHoverRow = useRef<Element | null>(null)
  /*
   * hover 那块:跟指针。只动 transform。
   *
   * `instant` = **当场落位,不播那 160ms**(2026-11-25):列表的结构变了(收 / 展、显示更多、
   * 新会话进桶)而指针没动 —— 那时膜该跟着它那一行瞬移,而不是从旧位置滑过去。那不是
   * 「从一个 item 移到另一个 item」,没有东西可滑。
   */
  const moveHoverVeil = useCallback(
    (el: Element | null, instant = false) => {
      const tree = treeRef.current
      const veil = hoverVeil.current
      if (!tree || !veil) return
      if (!el) {
        veil.removeAttribute('data-on')
        return
      }
      const rect = el.getBoundingClientRect()
      /*
       * **看不见的行不落位**(2026-10-27,用户:「组收起来之后,active 的颜色会覆盖到
       * 别的元素上」)。收起的那一组里,行要么被卸载、要么 `display: none` —— 后者
       * `getBoundingClientRect()` 全是 0,`top` 于是算成 0 或一个乱值,膜就被摆到
       * 列表顶上,盖在别的组上面。宽高为 0 = 没有可覆盖的地方,直接收起。
       */
      if (rect.width === 0 || rect.height === 0) {
        veil.removeAttribute('data-on')
        return
      }
      /*
       * **加回滚动量**(2026-10-27,用户截图:膜比目标行低了两行)。
       * 两个 rect 相减是**视口**里的差,而这块膜是 `position: absolute` 长在
       * **滚动内容**里的 —— 列表滚过 48px 之后,视口差只有 108,内容坐标却是
       * 108 + 48。少了这一项,膜就停在下面两行的位置上。
       */
      /*
       * **第一次出现不滑**(2026-11-24 用户:从 1 移开、再从 3 进来,阴影会从 1 滑到 3)。
       *
       * 病根:隐藏只撤 `data-on`(只改 opacity),`transform` 仍停在上一行;下一次
       * 出现时 CSS 的 160ms 过渡从旧位置滑到新位置。判据是「它出现之前是不是关着」——
       * 关着就先把 transform 落位、这一帧不过渡,再点亮。
       */
      const wasOn = veil.hasAttribute('data-on')
      const snap = instant || !wasOn
      if (snap) veil.style.transition = 'none'
      const top = Math.round(rect.top - tree.getBoundingClientRect().top + tree.scrollTop)
      veil.style.transform = `translate3d(0, ${top}px, 0)`
      /*
       * **高度跟着那条走**(2026-10-27)。节头 26、会话行 28 —— 从前这块膜写死
       * `--expose-row-h`,悬停到节头上时会多出 2px 盖到下一行,看起来像「膜没对准」。
       * 一次 hover 只写一次高度,不是每帧,代价可以忽略。
       */
      veil.style.height = `${Math.round(rect.height)}px`
      if (snap) {
        // 强制一次布局,让「落位」在 transition 恢复之前生效。
        void veil.offsetHeight
        veil.style.transition = ''
      }
      /* CSS 读的是 `[data-on]`(两格选中膜共用同一条规则),不是 class。 */
      veil.setAttribute('data-on', '')
    },
    [treeRef],
  )

  /* 选中那块:换一行 = 旧格淡出、新格淡入。不位移。**跟的是当前会话**(`aria-selected`),不是键盘位。 */
  /*
   * **选中底已经不在这一层了**(2026-10-27,用户:「active 不就该是这个元素自己的吗」)。
   *
   * 它曾经是两块绝对定位的膜,由 JS 追着「当前会话那一行」的 `offsetTop` 跑 ——
   * 于是每出现一种新情况(收起组、发消息重排、滚动)就要补一次依赖,而漏掉一次
   * 屏幕上就是「颜色挂在一条不相干的会话旁边」。
   *
   * 现在它回到 `.row[aria-selected='true']` 的 background:元素在哪,底就在哪,
   * 天生一体、无同步可做。切换时旧行淡出、新行淡入(各 120ms),就是选的 A 方案。
   */

  /*
   * ── 排序动画(FLIP,2026-10-27)────────────────────────────────────────────
   * 发一条消息 / 换一次排序,行会换位置。瞬移看起来像「列表崩了一下」,而滑过去
   * 人能看到「它上去了」。
   *
   * 做法是经典的 FLIP:渲染前记每行的 `offsetTop`,渲染后比 —— 位置变了的先
   * `translateY(旧 - 新)` 挪回旧位置,下一帧放开过渡回到 0。
   * 四条硬约束:
   *  · **只动 `transform`**(不碰布局,见 ui-state skill 第 10 条);
   *  · **行的集合变了就不滑**(2026-11-25 用户:「收起一个 group,别的 group 也像在收」)。
   *    收 / 展、显示更多、新会话进桶都会让行进出 —— 那时整棵列表的结构变了,活下来的
   *    行只是被顶上去了,滑过去读起来就是「下面那一组也在收」。**FLIP 只服务「同一批行
   *    换位置」**这一件事。膜的落点也在这一支里跟上(见下);
   *  · **新出现 / 消失的行不滑**(`before === undefined` 直接跳过)—— 进场从别处
   *    飞过来是错的语言;
   *  · **首次挂载不滑**(表空 → 全算「新出现」)。
   */
  const prevTops = useRef(new Map<string, number>())

  useLayoutEffect(() => {
    const tree = treeRef.current
    if (!tree) return
    const rows = [...tree.querySelectorAll<HTMLElement>('[data-session-id]')]
    const next = new Map<string, number>()
    for (const row of rows) {
      const id = row.dataset.sessionId
      if (!id) continue
      next.set(id, row.offsetTop)
    }
    const prev = prevTops.current
    prevTops.current = next
    /*
     * 行集合不一样 = 结构变了,不是重排。整棵列表跟着跳,一行都不滑。
     * 指针没动,所以膜要按它压着的那一行**当场**重落位(它要是跟着没了就收起来)——
     * 否则膜会停在旧内容坐标上,盖在一条不相干的会话旁边。
     */
    const sameRows = prev.size === next.size && [...next.keys()].every((id) => prev.has(id))
    if (!sameRows) {
      const hovered = lastHoverRow.current
      if (hovered && tree.contains(hovered)) moveHoverVeil(hovered, true)
      else if (hovered) {
        moveHoverVeil(null)
        lastHoverRow.current = null
      }
      return
    }
    for (const row of rows) {
      const id = row.dataset.sessionId
      if (!id) continue
      const before = prev.get(id)
      const top = next.get(id) ?? 0
      if (before === undefined || before === top) continue
      const dy = before - top
      row.style.transition = 'none'
      row.style.transform = `translateY(${dy}px)`
      requestAnimationFrame(() => {
        row.style.transition = 'transform 240ms cubic-bezier(0.22, 0.61, 0.36, 1)'
        row.style.transform = ''
      })
      row.addEventListener(
        'transitionend',
        () => {
          row.style.transition = ''
          row.style.transform = ''
        },
        { once: true },
      )
    }
  }, [orderKey, treeRef, moveHoverVeil])

  /*
   * hover 那块膜的落点。**已选中的那条不叠 hover 底**(2026-10-27 用户):
   * 「我在哪儿」不该被「我要去哪儿」盖住 —— 那两句话指的是同一个地方时,
   * 再亮一层只会让人以为选中变了。⋯ 按钮照常出现(它不走这条路)。
   */
  const handlePointerOver = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      onPointerOver(e)
      /*
       * **组头不铺薄膜**(2026-11-28 用户:「sessions 的 group 不要 hover,只文字有一个高亮效果」)。
       *
       * 组头(节头 / 目录组头)是结构线,压在它上面的那块整行底读起来像是「这一组
       * 被选中了」;它自己的反馈只走字色(`SectionHead.module.css` 的 `.head:hover`)。
       * 判据读 `data-section-id`:那是 `SectionHead` 自己的身份,`MoreRow` 与会话行
       * 都没有它 —— 后者照旧上膜。
       */
      const row = (e.target as HTMLElement | null)?.closest?.('[role="treeitem"]')
      const veil = hoverVeil.current
      /*
       * **当前会话那条也不亮 hover 膜**。判据读行上的 `aria-selected`(渲染结果)。
       * 这里除了不移动,还**把不透明度写成 inline 0** —— 只靠撤 `data-on` 那一下
       * 实测拦不住(会有别的 pointerover 把它又点亮),inline 优先级最高,是硬保证。
       */
      if (!row || row.hasAttribute('data-section-id') || row.getAttribute('aria-selected') === 'true') {
        lastHoverRow.current = null
        moveHoverVeil(null)
        if (veil) veil.style.opacity = '0'
        return
      }
      if (veil) veil.style.opacity = ''
      lastHoverRow.current = row
      moveHoverVeil(row)
    },
    [moveHoverVeil, onPointerOver],
  )

  const handlePointerLeave = useCallback(() => {
    lastHoverRow.current = null
    moveHoverVeil(null)
    leaveSessionRow()
  }, [moveHoverVeil])

  return (
    <div
      ref={listRef}
      className={`${tree.scroll} ${s.list}`}
      data-testid={`session-sidebar-list-${mode}`}
      data-shown={shown ? '' : undefined}
    >
      <div
        ref={treeRef}
        data-focus-ring="none"
        className={tree.tree}
        role="tree"
        tabIndex={0}
        aria-label={label}
        aria-activedescendant={activeDom}
        onPointerOver={handlePointerOver}
        onPointerLeave={handlePointerLeave}
      >
        {/* 一块底:跟指针滑动的那块。**选中底不在这里** —— 它是行自己的 background。 */}
        <div ref={hoverVeil} className={s.hoverVeil} aria-hidden="true" data-hover-veil="" />
        {children}
      </div>
    </div>
  )
}

/**
 * 展开被截断时那一行 **「显示更多」**(2026-11-14:一节先摊 `SECTION_ROWS` 行,不铺满屏幕)。
 *
 * 它长在 `role="group"` 里,所以形状上必须是一枚 `role="treeitem"`(与 `SectionHead` 同一条判例:
 * 树的孩子只能是 treeitem / group,一枚裸按钮在里面是「不允许的孩子」)。键盘不占 Tab 位 ——
 * 由树容器接(方向键走到它、↵ 加载下一批),Tab 序里没有它。
 */
const MoreRow = memo(function MoreRow({
  head,
  rest,
  onLoadMore,
}: {
  /** 节头的身份(加载哪一节的下一批)。 */
  head: string
  /** 还剩几条没摊出来。 */
  rest: number
  onLoadMore: (head: string) => void
}) {
  const t = useT()
  return (
    /* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus --
     * 与 `SectionHead` / `SessionRow` 同一条:APG 的 activedescendant 形,键盘等价物(↓ 走到 / ↵ 触发)
     * 由 `role="tree"` 容器接,项本身故意不可聚焦。 */
    <div
      role="treeitem"
      id={`expose-more-${head}`}
      data-testid={`expose-more-${head}`}
      className={s.more}
      data-more=""
      data-focus-ring="active"
      aria-level={2}
      aria-selected={false}
      onClick={() => onLoadMore(head)}
    >
      <span className={s.moreLabel}>{t('sessionSidebar.moreRows')}</span>
      <span className={s.moreRest}>{t('sessionSidebar.moreRest', { count: rest })}</span>
    </div>
  )
})

function ListState({ phase, error, hasCards, empty }: { phase: 'initial' | 'ready'; error: string | null; hasCards: boolean; empty: string }) {
  const t = useT()
  if (error && !hasCards) {
    return (
      <div className={tree.state}>
        <span className={tree.stateTitle}>{t('expose.disconnectedTitle')}</span>
        <span className={tree.stateHint}>{error}</span>
      </div>
    )
  }
  if (phase === 'initial') {
    return (
      <div className={tree.state}>
        <span className={tree.stateHint}>{t('expose.loading')}</span>
      </div>
    )
  }
  return <p className={tree.noMatch}>{empty}</p>
}

/* ── 节与组 ────────────────────────────────────────────────────────────── */

type RowMark = { readonly icon: LucideIcon; readonly tone: 'faint' | 'strong'; readonly label?: string }
type RowLight = { readonly tone: 'warn' | 'bad'; readonly label: string }

/** 行上那几只手(身份稳得住:只随语言与筛选词换)。 */
interface RowHands {
  readonly t: TFn
  readonly query: string
  readonly projectMark: RowMark
  readonly lights: Readonly<Record<ProjectLight, RowLight>>
  readonly onEnter: (sessionId: string) => void
  readonly onMenu: (sessionId: string, point: { x: number; y: number }) => void
  readonly onDragPointerDown: (sessionId: string, e: ReactPointerEvent<HTMLElement>) => void
  readonly onRenameCommit: (sessionId: string, title: string) => void
  readonly onRenameCancel: () => void
}

/** 随选中 / 键盘位 / 菜单 / 改名换的几格(只带落在这一节里的 id;节那一层比成每行的布尔)。 */
interface RowFlags {
  readonly now: number
  readonly selectedId: string | null
  readonly activeId: string | null
  readonly renamingId: string | null
  readonly menuRowId: string | null
}

function rowViewOf(row: SidebarRow, sectioned: boolean, hands: RowHands, flags: RowFlags) {
  return (
    <SidebarRowView
      key={row.id}
      rowId={row.id}
      card={row.card}
      pair={row.pair}
      time={formatRelativeTime(rowTimeLabel(row.at, flags.now, sectioned), hands.t)}
      light={row.light}
      current={rowContainsSession(row, flags.selectedId)}
      active={flags.activeId === row.id}
      menuOpen={rowContainsSession(row, flags.menuRowId)}
      renaming={rowContainsSession(row, flags.renamingId)}
      hands={hands}
    />
  )
}

const ChatSectionView = memo(function ChatSectionView({
  section,
  collapsed,
  cap,
  kept,
  selected,
  onLoadMore,
  headActive,
  onToggle,
  hands,
  flags,
}: {
  section: ChatSection
  collapsed: boolean
  /** 展开时摊几行。 */
  cap: number
  /** 收起时粘住的那几条。 */
  kept: ReadonlySet<string>
  /** 聊天区此刻打开的那条(它在这一节里就摊着)。 */
  selected: string | null
  onLoadMore: (head: string) => void
  headActive: boolean
  onToggle: (headId: string) => void
  hands: RowHands
  flags: RowFlags
}) {
  const headId = chatHeadId(section.id)
  const rows = shownRows(section.rows, collapsed, { cap, kept, selected })
  return (
    <div className={tree.section}>
      <SectionHead id={headId} label={{ kind: 'key', key: CHAT_SECTION_LABEL[section.id] }} expanded={!collapsed} active={headActive} onToggle={onToggle} />
      {rows.length > 0 && (
        <div className={tree.group} role="group" aria-labelledby={`expose-section-${headId}`}>
          {/* 置顶那一节不按日子分,行上照常写「昨天 / 周三」;按日子分的节里昨天那一节写时:分(节头已经说了昨天)。 */}
          {rows.map((row) => rowViewOf(row, section.id !== 'pinned', hands, flags))}
          {!collapsed && rows.length < section.rows.length && (
            <MoreRow head={headId} rest={section.rows.length - rows.length} onLoadMore={onLoadMore} />
          )}
        </div>
      )}
    </div>
  )
})

const DirGroupView = memo(function DirGroupView({
  group,
  collapsed,
  cap,
  kept,
  selected,
  onLoadMore,
  headActive,
  menuOpen,
  onToggle,
  onNewHere,
  onMenu,
  hands,
  flags,
}: {
  group: DirGroup
  collapsed: boolean
  cap: number
  kept: ReadonlySet<string>
  selected: string | null
  onLoadMore: (head: string) => void
  headActive: boolean
  menuOpen: boolean
  onToggle: (headId: string) => void
  onNewHere: (dir: string) => void
  onMenu: (dir: string, point: { x: number; y: number }) => void
  hands: RowHands
  flags: RowFlags
}) {
  const { t } = hands
  const headId = dirHeadId(group.dir)
  const head = dirHeadOf(group.dir)
  const empty = group.rows.length === 0
  // 展开先摊 `cap` 行、收起只摊粘住的那几条(判词在 `shownRows`)。
  const rows = shownRows(group.rows, collapsed, { cap, kept, selected })
  const hover = usePreviewHover(headActive)
  const recent = hover.anchor ? latestRowOf(group.rows) : null
  return (
    <div className={tree.section} data-dir={group.dir}>
      {/*
       * 组头(方案一):名字用节头的样子从 14 起笔,箭头紧跟名字一小格,右端一枚 +(悬停才出;空组常显 —— 不然空组头
       * 上什么提示都没有)。完整路径在悬停预览卡里(组头只写目录名,同名目录靠它分);目录的动作表走右键 / ⇧F10。
       */}
      <SectionHead
        id={headId}
        label={{ kind: 'text', text: head.parent ? `${head.name}  ${head.parent}` : head.name }}
        expanded={!collapsed}
        active={headActive}
        onToggle={onToggle}
        caret="after-label"
        actionsShown={empty}
        onHoverStart={hover.onHoverStart}
        onHoverEnd={hover.onHoverEnd}
        menuOpen={menuOpen}
        onMenu={(_id, point) => onMenu(group.dir, point)}
        actions={
          <IconButton
            icon={Plus}
            size="xs"
            tip={false}
            tabIndex={-1}
            label={t('sessionSidebar.newIn', { name: head.name })}
            testId={`dir-head-new-${group.dir}`}
            onClick={() => onNewHere(group.dir)}
          />
        }
      />
      {rows.length > 0 && (
        <div className={tree.group} role="group" aria-labelledby={`expose-section-${headId}`}>
          {rows.map((row) => rowViewOf(row, false, hands, flags))}
          {!collapsed && rows.length < group.rows.length && (
            <MoreRow head={headId} rest={group.rows.length - rows.length} onLoadMore={onLoadMore} />
          )}
        </div>
      )}
      {!menuOpen && (
        <DirPreview
          dir={group.dir}
          recent={recent ? { title: titleOf(recent.card, t), time: formatRelativeTime(rowTimeLabel(recent.at, flags.now, false), t) } : null}
          anchor={hover.anchor}
          onEnter={hover.onPreviewEnter}
          onLeave={hover.onHoverEnd}
        />
      )}
    </div>
  )
})

/** 编程模式最上面那一节「项目」:一个项目一行,不进任何目录组(U60)。节头与聊天节同一件、同样可收。 */
const ProjectSectionView = memo(function ProjectSectionView({
  rows,
  collapsed,
  cap,
  kept,
  selected,
  onLoadMore,
  headActive,
  onToggle,
  hands,
  flags,
}: {
  rows: readonly SidebarRow[]
  collapsed: boolean
  cap: number
  kept: ReadonlySet<string>
  selected: string | null
  onLoadMore: (head: string) => void
  headActive: boolean
  onToggle: (headId: string) => void
  hands: RowHands
  flags: RowFlags
}) {
  const shown = shownRows(rows, collapsed, { cap, kept, selected })
  return (
    <div className={tree.section} data-testid="session-sidebar-projects">
      <SectionHead
        id={PROJECTS_HEAD_ID}
        label={{ kind: 'key', key: 'sessionSidebar.sectionProjects' }}
        expanded={!collapsed}
        active={headActive}
        onToggle={onToggle}
        /* 箭头贴名字后面(2026-10-26 用户:「右箭头应该贴在 projects 文本的后面,而且只有 hover 才看到」)。
         * `SectionHead` 的 `.caret` 本来就是 `opacity: 0`,悬停 / 键盘走到 / 收起时才现 —— 与目录组头同一形。 */
        caret="after-label"
      />
      {shown.length > 0 && (
        <div className={tree.group} role="group" aria-labelledby={`expose-section-${PROJECTS_HEAD_ID}`}>
          {shown.map((row) => rowViewOf(row, false, hands, flags))}
          {!collapsed && shown.length < rows.length && (
            <MoreRow head={PROJECTS_HEAD_ID} rest={rows.length - shown.length} onLoadMore={onLoadMore} />
          )}
        </div>
      )}
    </div>
  )
})

/**
 * 编程模式「新会话」那张菜单(样例页方案一):先问放在哪个目录(按最近用过排),下面「或者开一个项目」列最前面
 * 三个目录各一项「在 X 开项目」。贴在那一行下面、跟着它滚(`anchor` 档)。列表里还没有目录时只有一句说明与
 * 「添加工作目录」(这台客户端开得出系统选目录框时)。
 */
function NewSessionMenu({
  anchor,
  dirs,
  canAddDir,
  onClose,
  onNewIn,
  onProjectIn,
  onAddDir,
}: {
  anchor: () => DOMRect | null
  dirs: readonly string[]
  canAddDir: boolean
  onClose: () => void
  onNewIn: (dir: string) => void
  onProjectIn: (dir: string) => void
  onAddDir: () => void
}) {
  const t = useT()
  return (
    <Menu
      x={0}
      y={0}
      anchor={anchor}
      anchorPlace="below-start"
      label={t('sessionSidebar.newMenuLabel')}
      minWidth="var(--expose-dir-menu-w)"
      onClose={onClose}
    >
      {dirs.length === 0 ? (
        <>
          <MenuNote>{t('sessionSidebar.newMenuNoDirs')}</MenuNote>
          {canAddDir && <MenuItem onClick={onAddDir}>{t('sessionSidebar.addDir')}</MenuItem>}
        </>
      ) : (
        <>
          <MenuSection>{t('sessionSidebar.newMenuDirs')}</MenuSection>
          {dirs.map((dir) => (
            <MenuItem key={dir} onClick={() => onNewIn(dir)}>
              {dirHeadOf(dir).name}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuSection>{t('sessionSidebar.newMenuProject')}</MenuSection>
          {dirs.slice(0, NEW_MENU_PROJECT_DIRS).map((dir) => (
            <MenuItem key={dir} onClick={() => onProjectIn(dir)}>
              {t('sessionSidebar.newProjectIn', { name: dirHeadOf(dir).name })}
            </MenuItem>
          ))}
        </>
      )}
    </Menu>
  )
}

/** 「开项目」那一段列几个目录(样例页:最近用过的三个)。 */
const NEW_MENU_PROJECT_DIRS = 3

/**
 * 一行会话 / 项目。它只把卡片换成 `SessionRow` 认的几格原始值 —— 两层都是 `memo` 的、每格 prop 都稳得住
 * (卡片对象只在那一条变了时换,时间串在节那一层算好,回调入参带 id),所以一条记录到了只有那一行重渲
 * (旧树那段病历:400 行跟着整棵重造是 47.9ms)。
 */
const SidebarRowView = memo(function SidebarRowView({
  rowId,
  card,
  pair,
  time,
  light,
  current,
  active,
  menuOpen,
  renaming,
  hands,
}: {
  /** 行的身份(合并项 = 那一格两格标签的 refId)。 */
  rowId: string
  card: SidebarCard
  pair?: { readonly refId: string; readonly other: SidebarCard }
  time: string
  light: ProjectLight | null
  current: boolean
  active: boolean
  menuOpen: boolean
  renaming: boolean
  hands: RowHands
}) {
  const { t } = hands
  const project = card.kind === 'project'
  /*
   * **合并项 = 两个会话的一行**(分屏)。标题写成 `A ⫽ B`,与那一格标签的名字
   * 同一套记号;行首换成「两栏」字形。点这一行切的是**整格**——判词在
   * `enterRow` 与 `content/session-pairs`。
   */
  const title = pair ? `${titleOf(card, t)}${PAIR_JOIN}${titleOf(pair.other, t)}` : titleOf(card, t)
  const mark = project
    ? hands.projectMark
    : card.kind === 'chat'
      ? CHAT_MARK
      : card.pinned
        ? PINNED_MARK
        : CODING_MARK
  /*
   * **项目行不挂悬停提示**(2026-10-27 用户:「project 的 tooltip 给关掉」)。
   * 从前这里给 project 挂了 `workdir` 的全路径(项目行里目录不占地方,提示补上)。
   * 现在项目行是一个**分组头**:它自己不带可读的状态,悬停信息交给下方那几条线程,
   * 一片浮出来的路径反而是噪音。
   */
  const tip = undefined
  /*
   * **这一条此刻在干什么**(2026-10-26):在跑 / 等你批准 / 等你回答 —— 读数来自全局事件流
   * (`data/session-presence`),**一个钩子只订这一条会话那一格**,不订整张表。
   */
  const presence = usePresenceOf(card.id)
  const { anchor, onHoverStart, onHoverEnd, onPreviewEnter } = usePreviewHover(active)
  return (
    <>
    <SessionRow
      id={rowId}
      sessionId={card.id}
      title={title}
      splitTitle={pair ? { left: titleOf(card, t), right: titleOf(pair.other, t) } : undefined}
      providerId={project ? null : (card.providerId ?? null)}
      splitRightProvider={pair ? (pair.other.providerId ?? null) : null}
      presence={project ? null : presence}
      kind="chat"
      projectName={null}
      query={hands.query}
      depth={0}
      level={2}
      expandable={false}
      expanded={false}
      current={current}
      openState={null}
      active={active}
      menuOpen={menuOpen}
      renaming={renaming}
      showProject={false}
      project={project}
      time={time}
      t={t}
      onEnter={hands.onEnter}
      onToggleRoom={noop}
      onDragPointerDown={hands.onDragPointerDown}
      onRestore={noop}
      // 项目那一行没有动作表(它的动作在项目视图里,样例页上它既没有 ⋯ 也不接右键)。
      onMenu={project ? undefined : hands.onMenu}
      onRenameCommit={hands.onRenameCommit}
      onRenameCancel={hands.onRenameCancel}
      mark={mark}
      light={light ? hands.lights[light] : null}
      titleFaint={pair ? false : card.title === null}
      tip={tip}
      onHoverStart={onHoverStart}
      onHoverEnd={onHoverEnd}
    />
    {/*
      **浮层一次只允许一个**(2026-10-27,用户报「菜单和 preview 同时出现」)。
      菜单开着的时候不画 preview —— 两片浮层叠在一起,鼠标在菜单上、卡片还在旁边亮着,
      既分不清哪片接指针,也挡住了菜单下面那几行。
    */}
    {/*
      两个条件:
       · `!menuOpen` —— 浮层一次只允许一个(菜单开着时 preview 收起);
       · `!project`  —— **项目行不出预览卡**(2026-10-27 用户:「project 的 preview 先关掉」)。
         项目行是分组头,卡片里那几项(时间 / 目录 / 模型 / 渠道)说的是「这条会话」,
         对它没有意义。
    */}
    {!menuOpen && !project && (
    <SessionPreview
      card={card}
      presence={presence}
      anchor={anchor}
      time={time}
      onEnter={onPreviewEnter}
      onLeave={onHoverEnd}
    />
    )}
    </>
  )
})
