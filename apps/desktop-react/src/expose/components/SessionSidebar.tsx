import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
import { useStore } from 'zustand'
import { FolderPlus, MessageSquare, PanelsTopLeft, Pin, Plus, SquarePen, Terminal, type LucideIcon } from '../../components/icons'
import { usePanelVisibility } from '../../content/visibility'
import { sessionRefOf } from '../../content/session-ref'
import { hoverSessionRow, leaveSessionRow } from '../../data/chat-prefetch'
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

  // 选中 = 聊天区在看的那一条;看的是线程时选中它的项目(线程不进侧栏)。
  const selectedId = useMemo(() => {
    if (!currentSessionId) return null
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
          {!headerInStrip && <SessionModeTabs placement="inline" />}
          {/* 功能行:与会话行同形同高、图标落在同一条竖线上(样例页方案一)。 */}
          <div className={s.nav} data-testid="expose-nav">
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
  activeId,
  label,
  onPointerOver,
  children,
}: {
  mode: SidebarMode
  shown: boolean
  treeRef: RefObject<HTMLDivElement | null>
  activeId: string | null
  label: string
  onPointerOver: (e: ReactPointerEvent<HTMLElement>) => void
  children: ReactNode
}) {
  const activeDom = activeId === null ? undefined : isHeadId(activeId) ? `expose-section-${activeId}` : `expose-row-${activeId}`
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
        onPointerOver={onPointerOver}
        onPointerLeave={leaveSessionRow}
      >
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
        <span className={tree.stateHint}>{t('expose.disconnectedHint', { error })}</span>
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
  // 项目的目录不占地方,悬停时提示里写全路径(样例页方案一)。
  const tip = project && card.workdir ? card.workdir : undefined
  return (
    <SessionRow
      id={card.id}
      title={titleOf(card, t)}
      kind="chat"
      projectName={null}
      time={time}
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
      timeShown
      titleFaint={card.title === null}
      tip={tip}
    />
  )
})
