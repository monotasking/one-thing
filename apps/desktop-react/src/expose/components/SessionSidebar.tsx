import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
import { useStore } from 'zustand'
import { FolderPlus, MessageSquare, PanelsTopLeft, Pin, Plus, Search, SquarePen, Terminal, type LucideIcon } from '../../components/icons'
import { usePanelVisibility } from '../../content/visibility'
import { sessionRefOf } from '../../content/session-ref'
import { hoverSessionRow, leaveSessionRow } from '../../data/chat-prefetch'
import { refreshSessionStatuses, usePresenceOf } from '../../data/session-status'
import { PREVIEW_DELAY_MS, SessionPreview } from './SessionPreview'
import type { SessionSidebarBackend, SidebarCard } from '../../data/sessions-sidebar'
import { FocusScope } from '../../focus/FocusScope'
import { useFocusScopeActive } from '../../focus/useFocusScope'
import { useT, type MessageKey, type TFn } from '../../i18n'
import { currentKeymapPlatform, useKeymapState } from '../../keymap/store'
import { effectiveCombos, formatCombo } from '../../keymap/transitions'
import type { CommandId } from '../../keymap/types'
import { canRunClientActions } from '../../platform/host'
import { perfMark } from '../../services/perf'
import { IconButton } from '../../ui/IconButton'
import { Kbd } from '../../ui/Kbd'
import { Menu, MenuItem, MenuNote, MenuSection, MenuSeparator } from '../../ui/Menu'
import { useContentDrag } from '../../workbench/useContentDrag'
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
  orderDirs,
  projectRows,
  PROJECTS_HEAD_ID,
  rowTimeLabel,
  sidebarModeOf,
  visibleNodes,
  type ChatSection,
  type ChatSectionId,
  type DirGroup,
  type ProjectLight,
  type SidebarMode,
  type SidebarNode,
  type SidebarRow,
} from '../sidebar-model'
import { useSessionSidebarUi } from '../sidebar-store'
import { useExposeStore } from '../store'
import { CodingDirDialog } from './CodingDirDialog'
import { NavFilter, NavRow } from './NavRows'
import { AutoFocusSearch, ListErrorLine } from './Overview'
import { SectionHead } from './SectionHead'
import { SessionActionsMenu } from './SessionActionsMenu'
import { SessionModeTabs } from './SessionModeTabs'
import { SessionRow } from './SessionRow'
import { createSidebarActions } from './session-sidebar-actions'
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
 *     (幂等)并盯当前空间。**两种模式的列表都常驻**,切模式只翻显隐(`content-visibility: hidden` + `inert`),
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
  return node.kind === 'head' ? `expose-section-${node.id}` : `expose-row-${node.id}`
}

const titleOf = (card: SidebarCard, t: TFn) =>
  card.title ?? t(card.kind === 'chat' ? 'sessionSidebar.untitledChat' : 'sessionSidebar.untitledCoding')

type MenuState =
  | { readonly kind: 'row'; readonly id: string; readonly x: number; readonly y: number }
  | { readonly kind: 'dir'; readonly dir: string; readonly x: number; readonly y: number }

type DialogState = { readonly kind: 'move'; readonly id: string } | null

export function SessionSidebar({ backend }: { backend: SessionSidebarBackend }) {
  const t = useT()
  const { headerInStrip } = usePanelVisibility()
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

  const mode = useSessionSidebarUi((st) => st.mode)
  const query = useSessionSidebarUi((st) => st.query)
  const searching = useSessionSidebarUi((st) => st.searching)
  const collapsed = useSessionSidebarUi((st) => st.collapsed)
  const renamingId = useSessionSidebarUi((st) => st.renamingId)
  const activeId = useSessionSidebarUi((st) => st.activeId)
  const focusVisible = useSessionSidebarUi((st) => st.focusVisible)
  const remembered = useSessionSidebarUi((st) => st.dirOrder[spaceId])
  const currentSessionId = useExposeStore((st) => st.currentSessionId)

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
    return { now: at, chat: chatSections(cards.values(), { spaceId, now: at, query }) }
  }, [cards, spaceId, query])
  const listedDirs = dirs !== null && dirs.spaceId === spaceId ? dirs.items : null
  const dirOrder = useMemo(
    () => (listedDirs ? orderDirs(listedDirs, remembered, cards.values()) : []),
    [listedDirs, remembered, cards],
  )
  const projects = useMemo(() => projectRows(cards.values(), { spaceId, query, threads }), [cards, spaceId, query, threads])
  const coding = useMemo(() => codingGroups(cards.values(), dirOrder, { spaceId, query }), [cards, dirOrder, spaceId, query])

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

  const nodes = useMemo(() => visibleNodes(mode, chat, projects, coding, collapsed), [mode, chat, projects, coding, collapsed])
  /*
   * **收起态的指纹**(2026-10-27,用户:「组收起来之后 active 的颜色还在那儿」)。
   *
   * 选中那块膜的定位挂在 `useLayoutEffect([selectedId, treeRef])` 上 —— 收起一个组
   * 不改 `selectedId`、也不换 `treeRef`,所以那一格**根本不会重跑**,膜就留在原处:
   * 底下的行已经不在了,颜色却还挂在屏幕上,压到下一个组上。
   * 把「哪些组收着」揉成一个字符串递下去,收起 / 展开都会让 effect 重算一次。
   */
  const collapseKey = useMemo(
    () => Object.entries(collapsed).filter(([, v]) => v).map(([k]) => k).sort().join('|'),
    [collapsed],
  )
  /*
   * **列表顺序的指纹**(2026-10-27,用户:发一条消息之后组跑到上面,「active 在哪儿放着
   * 呢」)。选中那块膜的定位只认 `selectedId` / 折叠态 —— 而**重排**这两样一个都不改:
   * 行被挪到别的 y 坐标上,膜还钉在旧的 y 上,于是它挂在一条不相干的会话旁边。
   *
   * 顺序一变就重算一次。`selectedId` 没变、只是位置变了,这正是之前所有「膜不跟」的
   * bug 的同一个根:**effect 的依赖里没有「布局变了」这件事**。
   */
  const listOrderKey = useMemo(
    () =>
      [chat, projects, coding]
        .flatMap((part) =>
          Array.isArray(part) ? part.flatMap((p) => ('rows' in p ? p.rows.map((r) => r.id) : [])) : [],
        )
        .join('|'),
    [chat, projects, coding],
  )
  const activeTree = mode === 'chat' ? chatTreeRef : codingTreeRef
  const keyboardActive = focusVisible && activeId !== null ? activeId : null
  const activeNode = keyboardActive === null ? null : (nodes.find((node) => node.id === keyboardActive) ?? null)

  // 键盘位换了才把它带进视野 —— 按 DOM id(字符串)订,不按节点对象:一条推送重算一次投影,节点对象就换一批,
  // 而行集变化绝不触发滚动(分页四条不变量的第四条)。
  const activeDomId = activeNode ? domIdOf(activeNode) : null
  useEffect(() => {
    if (activeDomId) document.getElementById(activeDomId)?.scrollIntoView({ block: 'nearest' })
  }, [activeDomId])

  const enterRow = useCallback((sessionId: string) => {
    useSessionSidebarUi.getState().setActive(sessionId, false)
    useExposeStore.getState().enterSession(sessionId)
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
  const onNew = useCallback(() => {
    if (useSessionSidebarUi.getState().mode === 'chat') void actions.newChat()
    else setNewMenuOpen(true)
  }, [actions])

  const commands = useMemo(
    () => ({
      'content.new': onNew,
      // ⌘F = 搜索那一行原地变成输入框(焦点随之进去,判词在 `NavFilter` 那只组件上)。
      'view.find': () => useSessionSidebarUi.getState().openSearch(),
      'expose.pin': () => {
        const { activeId: id } = useSessionSidebarUi.getState()
        const card = id ? backend.store.getState().cards.get(id) : undefined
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
      } else if (backend.store.getState().cards.get(activeNode.id)?.kind !== 'project') {
        openRowMenuAt(activeNode.id, point)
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
      if (collapsed[activeNode.id]) ui.setCollapsed(activeNode.id, false)
      else if (nodes[index + 1] && nodes[index + 1].kind !== 'head') ui.setActive(nodes[index + 1].id, true)
      return
    }
    if (intent === 'collapse') {
      e.preventDefault()
      if (activeNode.kind === 'head') ui.setCollapsed(activeNode.id, true)
      else ui.setActive(activeNode.head, true)
      return
    }
    if (intent === 'enter') {
      e.preventDefault()
      if (activeNode.kind === 'head') ui.toggleCollapsed(activeNode.id)
      else useExposeStore.getState().enterSession(activeNode.id)
    }
  }

  /* ── 行上的几只手(入参带 id、身份稳得住,行的 memo 才成立)────────────── */

  const dragSessionId = useRef<string | null>(null)
  const startSessionDrag = useContentDrag({
    ref: () => (dragSessionId.current ? sessionRefOf(dragSessionId.current) : null),
  })
  const onDragPointerDown = useCallback(
    (sessionId: string, e: ReactPointerEvent<HTMLElement>) => {
      dragSessionId.current = sessionId
      startSessionDrag(e)
    },
    [startSessionDrag],
  )
  const onToggleHead = useCallback((headId: string) => {
    useSessionSidebarUi.getState().setActive(headId, false)
    useSessionSidebarUi.getState().toggleCollapsed(headId)
  }, [])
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
    for (const section of chat) for (const row of section.rows) map.set(row.id, chatHeadId(section.id))
    for (const row of projects) map.set(row.id, PROJECTS_HEAD_ID)
    for (const group of coding) {
      const head = dirHeadId(group.dir)
      for (const row of group.rows) map.set(row.id, head)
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
        <div {...scopeProps} className={s.view} onKeyDown={onTreeKey} data-testid="session-sidebar" data-mode={mode}>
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
            {/* 左端**留空**(2026-10-26 用户:「switch 左边我有其他东西要放」);这一行只放右端的模式开关。 */}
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
                menuOpen={newMenuOpen}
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
              selectedId={selectedId}
              collapseKey={collapseKey}
              orderKey={listOrderKey}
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
              selectedId={selectedId}
              collapseKey={collapseKey}
              orderKey={listOrderKey}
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
                remove: () => actions.remove(menuCard),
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
 * 一种模式的列表(滚动容器 + `role="tree"`)。两种都常驻:不在场的那一种 `content-visibility: hidden` + `inert`
 * (不画、不进无障碍树、不收焦点、滚动位置留着),切模式就是翻这一格。
 */
function SidebarTree({
  mode,
  shown,
  treeRef,
  selectedId,
  collapseKey,
  orderKey,
  activeId,
  label,
  onPointerOver,
  children,
}: {
  mode: SidebarMode
  shown: boolean
  treeRef: RefObject<HTMLDivElement | null>
  /** 当前会话(那行 `aria-selected`),选中那块膜的落点。 */
  selectedId: string | null
  /** 收起态的指纹;它一变就要重新给选中那块膜定位(行可能已经不在了)。 */
  collapseKey: string
  /** 列表顺序的指纹;它一变(发消息重排、新建、删除)就要重新给选中那块膜定位。 */
  orderKey: string
  activeId: string | null
  label: string
  onPointerOver: (e: ReactPointerEvent<HTMLElement>) => void
  children: ReactNode
}) {
  const activeDom = activeId === null ? undefined : isHeadId(activeId) ? `expose-section-${activeId}` : `expose-row-${activeId}`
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
  /* hover 那块:跟指针。只动 transform。 */
  const moveHoverVeil = useCallback(
    (el: Element | null) => {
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
      const top = Math.round(rect.top - tree.getBoundingClientRect().top + tree.scrollTop)
      veil.style.transform = `translate3d(0, ${top}px, 0)`
      /*
       * **高度跟着那条走**(2026-10-27)。节头 26、会话行 28 —— 从前这块膜写死
       * `--expose-row-h`,悬停到节头上时会多出 2px 盖到下一行,看起来像「膜没对准」。
       * 一次 hover 只写一次高度,不是每帧,代价可以忽略。
       */
      veil.style.height = `${Math.round(rect.height)}px`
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
   * 三条硬约束:
   *  · **只动 `transform`**(不碰布局,见 ui-state skill 第 10 条);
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
      const top = row.offsetTop
      next.set(id, top)
      const before = prevTops.current.get(id)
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
    prevTops.current = next
  })

  /*
   * hover 那块膜的落点。**已选中的那条不叠 hover 底**(2026-10-27 用户):
   * 「我在哪儿」不该被「我要去哪儿」盖住 —— 那两句话指的是同一个地方时,
   * 再亮一层只会让人以为选中变了。⋯ 按钮照常出现(它不走这条路)。
   */
  const handlePointerOver = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      onPointerOver(e)
      /*
       * **节头也要亮**(2026-10-27 用户:「工作目录里第一个 session item 没有薄膜」)——
       * 那个位置上坐的是 `Projects` 那一行**节头**,它是 `role="treeitem"`,但**没有
       * `data-session-id`**(它不是会话)。从前这里只认 `[data-session-id]`,于是它
       * hover 时只有自己那颗箭头按钮亮,没有一点「膜」。
       */
      const row = (e.target as HTMLElement | null)?.closest?.('[role="treeitem"]')
      const veil = hoverVeil.current
      /*
       * **当前会话那条不亮 hover 膜**。判据读行上的 `aria-selected`(渲染结果)。
       * 这里除了不移动,还**把不透明度写成 inline 0** —— 只靠撤 `data-on` 那一下
       * 实测拦不住(会有别的 pointerover 把它又点亮),inline 优先级最高,是硬保证。
       */
      if (!row || row.getAttribute('aria-selected') === 'true') {
        moveHoverVeil(null)
        if (veil) veil.style.opacity = '0'
        return
      }
      if (veil) veil.style.opacity = ''
      moveHoverVeil(row)
    },
    [moveHoverVeil, onPointerOver],
  )

  const handlePointerLeave = useCallback(() => {
    moveHoverVeil(null)
    leaveSessionRow()
  }, [moveHoverVeil])

  return (
    <div
      className={`${tree.scroll} ${s.list}`}
      data-testid={`session-sidebar-list-${mode}`}
      data-shown={shown ? '' : undefined}
      inert={!shown}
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
      card={row.card}
      time={formatRelativeTime(rowTimeLabel(row.at, flags.now, sectioned), hands.t)}
      light={row.light}
      current={flags.selectedId === row.id}
      active={flags.activeId === row.id}
      menuOpen={flags.menuRowId === row.id}
      renaming={flags.renamingId === row.id}
      hands={hands}
    />
  )
}

const ChatSectionView = memo(function ChatSectionView({
  section,
  collapsed,
  headActive,
  onToggle,
  hands,
  flags,
}: {
  section: ChatSection
  collapsed: boolean
  headActive: boolean
  onToggle: (headId: string) => void
  hands: RowHands
  flags: RowFlags
}) {
  const headId = chatHeadId(section.id)
  return (
    <div className={tree.section}>
      <SectionHead id={headId} label={{ kind: 'key', key: CHAT_SECTION_LABEL[section.id] }} expanded={!collapsed} active={headActive} onToggle={onToggle} />
      {!collapsed && (
        <div className={tree.group} role="group" aria-labelledby={`expose-section-${headId}`}>
          {/* 置顶那一节不按日子分,行上照常写「昨天 / 周三」;按日子分的节里昨天那一节写时:分(节头已经说了昨天)。 */}
          {section.rows.map((row) => rowViewOf(row, section.id !== 'pinned', hands, flags))}
        </div>
      )}
    </div>
  )
})

const DirGroupView = memo(function DirGroupView({
  group,
  collapsed,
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
  return (
    <div className={tree.section} data-dir={group.dir}>
      {/*
       * 组头(方案一):名字用节头的样子从 14 起笔,箭头紧跟名字一小格,右端一枚 +(悬停才出;空组常显 —— 不然空组头
       * 上什么提示都没有)。完整路径在悬停提示里(组头只写目录名,同名目录靠它分);目录的动作表走右键 / ⇧F10。
       */}
      <SectionHead
        id={headId}
        label={{ kind: 'text', text: head.parent ? `${head.name}  ${head.parent}` : head.name }}
        expanded={!collapsed}
        active={headActive}
        onToggle={onToggle}
        caret="after-label"
        actionsShown={empty}
        tip={group.dir}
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
      {!collapsed && !empty && (
        <div className={tree.group} role="group" aria-labelledby={`expose-section-${headId}`}>
          {group.rows.map((row) => rowViewOf(row, false, hands, flags))}
        </div>
      )}
    </div>
  )
})

/** 编程模式最上面那一节「项目」:一个项目一行,不进任何目录组(U60)。节头与聊天节同一件、同样可收。 */
const ProjectSectionView = memo(function ProjectSectionView({
  rows,
  collapsed,
  headActive,
  onToggle,
  hands,
  flags,
}: {
  rows: readonly SidebarRow[]
  collapsed: boolean
  headActive: boolean
  onToggle: (headId: string) => void
  hands: RowHands
  flags: RowFlags
}) {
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
      {!collapsed && (
        <div className={tree.group} role="group" aria-labelledby={`expose-section-${PROJECTS_HEAD_ID}`}>
          {rows.map((row) => rowViewOf(row, false, hands, flags))}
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
  card,
  time,
  light,
  current,
  active,
  menuOpen,
  renaming,
  hands,
}: {
  card: SidebarCard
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
  const mark = project ? hands.projectMark : card.kind === 'chat' ? CHAT_MARK : card.pinned ? PINNED_MARK : CODING_MARK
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
  /*
   * **悬停预览卡**(2026-10-26):指针停 400ms 才弹 —— 一路划过列表不该放烟花。
   * 状态住在这一行里(它本来就是一个 memo 组件),弹与收只重渲这一行。
   */
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /*
   * **切会话之后的一段静默期**(2026-10-27)。只清 `anchor` 不够:点击会把指针重新落回
   * 这一行(列表重渲、行位移都会再触发一次 `pointerenter`),400ms 后卡片自己又冒出来 ——
   * 用户看到的就是「点了它还在」。所以在切换之后压一小段,期间 `onHoverStart` 直接不理。
   * 500ms 比 PREVIEW_DELAY_MS(400)长一档:把「刚切完就重新弹」这一轮整个盖住。
   */
  const hoverSuppressedUntil = useRef(0)
  const onHoverStart = useCallback((rect: DOMRect) => {
    if (Date.now() < hoverSuppressedUntil.current) return
    if (previewTimer.current) clearTimeout(previewTimer.current)
    previewTimer.current = setTimeout(() => setAnchor(rect), PREVIEW_DELAY_MS)
  }, [])
  /*
   * **离开行不立刻收**(2026-10-26):指针要从行走到卡片上,那 10px 的空隙里必然会先
   * 触发一次「行 leave」。所以收起推迟 180ms —— 指针若进了卡片或桥,下面那两口会把它
   * 取消掉;没进,180ms 后它自己消失(与「扫过一行不该弹卡片」同一条节奏)。
   */
  const onHoverEnd = useCallback(() => {
    if (previewTimer.current) clearTimeout(previewTimer.current)
    previewTimer.current = setTimeout(() => setAnchor(null), 180)
  }, [])
  /*
   * **切换会话 = 收起预览卡**(2026-10-27,用户:「当我在切换 session 的时候,也要把这个
   * session preview 给关掉」)。
   *
   * 为什么光靠 hover 收不住:指针停在 A 那一行不动,但焦点已经跳到 B —— A 的 preview
   * 仍钉在屏幕上,而它描述的那条会话已经不是你在看的那条了。`active` 一变(不管是这一行
   * 被选中还是被取消选中)就把卡片收掉。
   *
   * 不担心「刚点开又弹回来」:指针没动就不会再触发 `onHoverStart`,那 400ms 的定时器
   * 不会重排。
   */
  /*
   * **全局收卡信号**(2026-10-27)。两个来源都归到这里:
   *  · `active` —— 键盘位换了(`⌘1/⌘2`、上下键),或这一行自己被选中/取消;
   *  · `previewCloseToken` —— `enterRow` 等任何「换会话」的入口。
   * 收的同时压一小段静默期:点击会让指针重新落回行上,不压就是「刚收起又弹出来」。
   */
  const closeToken = useSessionSidebarUi((st) => st.previewCloseToken)
  useEffect(() => {
    hoverSuppressedUntil.current = Date.now() + 500
    if (previewTimer.current) {
      clearTimeout(previewTimer.current)
      previewTimer.current = null
    }
    setAnchor(null)
  }, [active, closeToken])

  const onPreviewEnter = useCallback(() => {
    if (previewTimer.current) {
      clearTimeout(previewTimer.current)
      previewTimer.current = null
    }
  }, [])
  useEffect(
    () => () => {
      if (previewTimer.current) clearTimeout(previewTimer.current)
    },
    [],
  )
  return (
    <>
    <SessionRow
      id={card.id}
      title={titleOf(card, t)}
      presence={presence}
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
      titleFaint={card.title === null}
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
