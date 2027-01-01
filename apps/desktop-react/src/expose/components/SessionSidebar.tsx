import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { CalendarClock, Clock, Folder, FolderPlus, Layers, MessageSquare, PanelsTopLeft, Pin, Plus, Search, SquarePen, Terminal, type LucideIcon } from '../../components/icons'
import { sessionRefOf } from '../../content/session-ref'
import { sessionGroupIdsOfRowId, sessionPairRefOfRowId, unmergeSessionPair, useSessionPairs } from '../../content/session-pairs'
import { openNewAutomation } from '../../content/session-open'
import { PAIR_JOIN } from '../../content/kinds/pair-ref'
import { hoverSessionRow, leaveSessionRow } from '../../data/chat-prefetch'
import { refreshSessionStatuses, usePresenceOf, useSessionStatus } from '../../data/session-status'
import { SessionPreview } from './SessionPreview'
import type { SessionSidebarBackend, SidebarCard } from '../../data/sessions-sidebar'
import type { AutomationView } from '../../data/automations-backend'
import { automationsBackend, useAutomations } from '../../data/automations-source'
import { useRemoveAutomation } from '../../automation/automation-actions'
import { nextShort } from '../../automation/automation-words'
import { useConfirm } from '../../ui/Dialog'
import { FocusScope } from '../../focus/FocusScope'
import { useFocusScopeActive } from '../../focus/useFocusScope'
import { useT, type MessageKey, type TFn } from '../../i18n'
import { sessionTitleOf } from './session-title'
import { currentKeymapPlatform, useKeymapState } from '../../keymap/store'
import { effectiveCombos, formatCombo } from '../../keymap/transitions'
import type { CommandId } from '../../keymap/types'
import { canRunClientActions } from '../../platform/host'
import { perfMark } from '../../services/perf'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Kbd } from '../../ui/Kbd'
import { Menu, MenuItem, MenuNote, MenuSection, MenuSeparator } from '../../ui/Menu'
import { useContentDrag } from '../../workbench/useContentDrag'
import type { ContentRef } from '../../workbench/kinds'
import { WorkspaceTitle } from '../../workspace/components/WorkspaceTitle'
import { useCurrentSpaceId } from '../../workspace/current'
import { exposeIntentOf, stepRowIndex } from '../keys'
import {
  automationSection,
  AUTOMATIONS_HEAD_ID,
  NEW_AUTOMATION_NODE_ID,
  NO_AUTOMATION_SECTION,
  withoutAutomationDirs,
  withoutAutomations,
  type AutomationSection,
  activityOf,
  chatHeadId,
  chatSections,
  codingGroups,
  codingRecentRows,
  dirHeadId,
  dirHeadOf,
  dirsByRecentUse,
  isHeadId,
  latestRowOf,
  orderDirs,
  projectRows,
  threadLights,
  PROJECTS_HEAD_ID,
  RECENT_LIST_ID,
  rowCapOf,
  rowContainsSession,
  rowMembersOf,
  rowTimeLabel,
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
import { CodingOrderMenu } from './CodingOrderMenu'
import { DirPreview } from './DirPreview'
import { NavFilter } from './NavRows'
import { ListErrorLine } from './Overview'
import { usePreviewHover } from './preview-hover'
import { useListReorder, type ListReorder } from '../../ui/list-reorder'
import { SectionHead } from './SectionHead'
import { SessionActionsMenu } from './SessionActionsMenu'
import { SessionModeTabs } from './SessionModeTabs'
import { SessionRow } from './SessionRow'
import { createSidebarActions } from './session-sidebar-actions'
import { useWarmHiddenList } from './session-sidebar-warm-list'
import { formatRelativeTime } from './session-time'
import { AttentionCard, type AttentionCardItem } from './AttentionCard'
import { ATTENTION_MAX, attentionItems } from '../attention-model'
import tree from './SessionTree.module.css'
import s from './SessionSidebar.module.css'

const CHAT_SECTION_LABEL: Readonly<Record<ChatSectionId, MessageKey>> = {
  pinned: 'expose.sectionPinned',
  today: 'expose.sectionToday',
  yesterday: 'expose.sectionYesterday',
  earlier: 'sessionSidebar.sectionEarlier',
}

/** 「需要你」卡片看哪几种会话:跟着模式走,与下面那张列表同一个范围。 */
const ATTENTION_KINDS = {
  chat: new Set<SidebarCard['kind']>(['chat']),
  coding: new Set<SidebarCard['kind']>(['coding', 'project']),
} as const
/** 「在跑」那张小卡片最多列几条(样稿里通常一两条;更多的仍在列表里转着圈)。 */
const RUNNING_MAX = 3
const CHAT_MARK = { icon: MessageSquare, tone: 'faint' } as const
const CODING_MARK = { icon: Terminal, tone: 'faint' } as const
const AUTOMATION_MARK = { icon: Clock, tone: 'faint' } as const
const PINNED_MARK = { icon: Pin, tone: 'strong' } as const

const LIGHT_TONE: Readonly<Record<ProjectLight, 'warn' | 'bad'>> = { attention: 'warn', failed: 'warn' }
const LIGHT_LABEL: Readonly<Record<ProjectLight, MessageKey>> = {
  attention: 'sessionSidebar.lightAttention',
  failed: 'sessionSidebar.lightFailed',
}

const noop = () => undefined

const NO_ROWS: readonly SidebarRow[] = []

const NO_GROUPS: readonly DirGroup[] = []

const NO_ROWS_KEPT: ReadonlySet<string> = new Set()

const nodeOrderKey = (nodes: readonly SidebarNode[]) => nodes.map((node) => node.id).join('\u0000')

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

function domIdOf(node: SidebarNode): string {
  if (node.kind === 'head') return `expose-section-${node.id}`
  return node.kind === 'more' ? `expose-more-${node.id.slice('more:'.length)}` : `expose-row-${node.id}`
}

const titleOf = (card: SidebarCard, t: TFn) => sessionTitleOf(card, t)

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
  const cardIdsKey = useMemo(() => [...cards.keys()].join('\u0000'), [cards])
  useEffect(() => {
    if (!cardIdsKey) return
    void refreshSessionStatuses(cardIdsKey.split('\u0000'))
  }, [cardIdsKey])
  const dirs = useStore(backend.store, (st) => st.dirs)
  const threads = useStore(backend.store, (st) => st.threads)
  const lights = useStore(backend.store, useShallow((st) => threadLights(st.threads)))

  const mode = useSessionSidebarUi((st) => st.mode)
  const codingOrder = useSessionSidebarUi((st) => st.codingOrder)
  const query = useSessionSidebarUi((st) => st.query)
  const searching = useSessionSidebarUi((st) => st.searching)
  const collapsed = useSessionSidebarUi((st) => st.collapsed)
  const renamingId = useSessionSidebarUi((st) => st.renamingId)
  const activeId = useSessionSidebarUi((st) => st.activeId)
  const focusVisible = useSessionSidebarUi((st) => st.focusVisible)
  const remembered = useSessionSidebarUi((st) => st.dirOrder[spaceId])
  const currentSessionId = useExposeStore((st) => st.currentSessionId)
  const sessionPairs = useSessionPairs()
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
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const newRowRef = useRef<HTMLButtonElement>(null)
  const newRowAnchor = useCallback(() => newRowRef.current?.getBoundingClientRect() ?? null, [])

  const { automations } = useAutomations()
  const listedCards = useMemo(() => withoutAutomations(cards, automations), [cards, automations])
  const { now, chat } = useMemo(() => {
    const at = Date.now()
    return { now: at, chat: chatSections(listedCards.values(), { spaceId, now: at, query, pairs: pairsByMember }) }
  }, [listedCards, spaceId, query, pairsByMember])
  const canAutomate = automationsBackend() !== undefined
  const automated = useMemo(
    () => (canAutomate ? automationSection(cards, automations, { spaceId, query }) : NO_AUTOMATION_SECTION),
    [canAutomate, cards, automations, spaceId, query],
  )
  const automationById = useMemo(() => new Map(automations.map((one) => [one.sessionId, one])), [automations])
  const statusById = useSessionStatus((st) => st.byId)
  const attention = useMemo(
    () => attentionItems(listedCards.values(), statusById, { spaceId, kinds: ATTENTION_KINDS[mode], now }),
    [listedCards, statusById, spaceId, mode, now],
  )
  const attentionNeeds = useMemo(() => attention.filter((item) => item.kind !== 'running'), [attention])
  const attentionShown = useMemo<readonly AttentionCardItem[]>(
    () =>
      [
        ...attentionNeeds.slice(0, ATTENTION_MAX),
        ...attention.filter((item) => item.kind === 'running').slice(0, RUNNING_MAX),
      ].map((item) => ({
        sessionId: item.sessionId,
        kind: item.kind,
        title: titleOf(item.card, t),
        time: formatRelativeTime(rowTimeLabel(item.at, now, false), t),
      })),
    [attention, attentionNeeds, now, t],
  )
  const listedDirs = useMemo(
    () => (dirs !== null && dirs.spaceId === spaceId ? withoutAutomationDirs(dirs.items, cards, automations) : null),
    [dirs, spaceId, cards, automations],
  )
  const dirOrder = useMemo(
    () => (listedDirs ? orderDirs(listedDirs, remembered, cards.values()) : []),
    [listedDirs, remembered, cards],
  )
  const projects = useMemo(
    () => (codingOrder === 'dir' ? projectRows(listedCards.values(), { spaceId, query, threads }) : NO_ROWS),
    [codingOrder, listedCards, spaceId, query, threads],
  )
  const coding = useMemo(
    () => (codingOrder === 'dir' ? codingGroups(listedCards.values(), dirOrder, { spaceId, query, lights, pairs: pairsByMember }) : NO_GROUPS),
    [codingOrder, listedCards, dirOrder, spaceId, query, lights, pairsByMember],
  )
  const recent = useMemo(
    () => (codingOrder === 'activity' ? codingRecentRows(listedCards.values(), dirOrder, { spaceId, query, threads, lights, pairs: pairsByMember }) : NO_ROWS),
    [codingOrder, listedCards, dirOrder, spaceId, query, threads, lights, pairsByMember],
  )

  useEffect(() => {
    if (complete && listedDirs) useSessionSidebarUi.getState().rememberDirOrder(spaceId, dirOrder)
  }, [complete, listedDirs, spaceId, dirOrder])

  const openCard = useRef<{ readonly id: string; readonly mode: SidebarMode } | null>(null)
  useEffect(() => {
    if (!currentSessionId) return
    const card = cards.get(currentSessionId)
    if (!card) return
    const of: SidebarMode | null = card.parentId !== null ? 'coding' : sidebarModeOf(card)
    if (!of) return
    const ui = useSessionSidebarUi.getState()
    ui.rememberOpen(of, card.parentId ?? currentSessionId)
    const before = openCard.current
    openCard.current = { id: currentSessionId, mode: of }
    if (before?.id === currentSessionId && before.mode !== of && ui.mode === before.mode) ui.setMode(of)
  }, [currentSessionId, cards])

  const selectedId = useMemo(() => {
    if (!currentSessionId) return null
    return cards.get(currentSessionId)?.parentId ?? currentSessionId
  }, [currentSessionId, cards])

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

  const liveKey = useSessionStatus((st) =>
    Object.entries(st.byId)
      .filter(([, status]) => status.running || status.pendingPermissions > 0)
      .map(([id]) => id)
      .sort()
      .join('\u0000'),
  )
  const live = useMemo(() => new Set(liveKey ? liveKey.split('\u0000') : []), [liveKey])

  const rowsByHead = useMemo(() => {
    const map = new Map<string, readonly SidebarRow[]>()
    for (const section of chat) map.set(chatHeadId(section.id), section.rows)
    map.set(PROJECTS_HEAD_ID, projects)
    map.set(RECENT_LIST_ID, recent)
    for (const group of coding) map.set(dirHeadId(group.dir), group.rows)
    if (automated.kind === 'rows') map.set(AUTOMATIONS_HEAD_ID, automated.rows)
    return map
  }, [chat, projects, recent, coding, automated])

  const keptStore = useSessionSidebarUi((st) => st.kept)
  const collapsedAt = useSessionSidebarUi((st) => st.collapsedAt)
  const more = useSessionSidebarUi((st) => st.more)
  const keptSets = useMemo(() => {
    const map = new Map<string, ReadonlySet<string>>()
    for (const [head, ids] of Object.entries(keptStore)) map.set(head, new Set(ids))
    return map
  }, [keptStore])
  const keptOf = (head: string): ReadonlySet<string> => keptSets.get(head) ?? NO_ROWS_KEPT
  const capOf = (head: string) => rowCapOf(head, more[head] ?? 0)
  const windowOf = (head: string): SectionWindow => ({ cap: capOf(head), kept: keptOf(head), selected: selectedId })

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
  const loadMore = useCallback((head: string) => useSessionSidebarUi.getState().loadMore(head), [])

  useEffect(() => {
    const ui = useSessionSidebarUi.getState()
    const add: Record<string, string[]> = {}
    const unknown: string[] = []
    for (const [head, rows] of rowsByHead) {
      if (!ui.collapsed[head]) continue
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
    () => visibleNodes('chat', chat, projects, coding, automated, collapsed, windowOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, projects, coding, automated, collapsed, keptSets, more],
  )
  const codingNodes = useMemo(
    () => visibleNodes('coding', chat, projects, coding, automated, collapsed, windowOf, recent),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, projects, recent, coding, automated, collapsed, keptSets, more],
  )
  const nodes = mode === 'chat' ? chatNodes : codingNodes
  const chatOrderKey = useMemo(() => nodeOrderKey(chatNodes), [chatNodes])
  const codingOrderKey = useMemo(() => nodeOrderKey(codingNodes), [codingNodes])
  const activeTree = mode === 'chat' ? chatTreeRef : codingTreeRef
  const keyboardActive = focusVisible && activeId !== null ? activeId : null
  const activeNode = keyboardActive === null ? null : (nodes.find((node) => node.id === keyboardActive) ?? null)

  const activeDomId = activeNode ? domIdOf(activeNode) : null
  useEffect(() => {
    if (activeDomId) document.getElementById(activeDomId)?.scrollIntoView({ block: 'nearest' })
  }, [activeDomId])

  const enterRow = useCallback((rowId: string) => {
    useSessionSidebarUi.getState().setActive(rowId, false)
    const ids = sessionGroupIdsOfRowId(rowId)
    const current = useExposeStore.getState().currentSessionId
    const target = ids ? (ids.includes(current) ? current : ids[0]) : rowId
    useExposeStore.getState().enterSession(target)
    useSessionSidebarUi.getState().closePreviews()
  }, [])

  const restingTarget = useCallback(() => {
    const root = rootRef.current
    const renaming = root?.querySelector<HTMLInputElement>('[data-expose-rename]')
    if (renaming) return renaming
    const { focusVisible: onRows, mode: shownMode } = useSessionSidebarUi.getState()
    const searchBox = root?.querySelector<HTMLInputElement>('[data-expose-search]')
    if (searchBox && !onRows) return searchBox
    return shownMode === 'chat' ? chatTreeRef.current : codingTreeRef.current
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
    if (!dir) {
      setNewMenuOpen(true)
      return
    }
    void actions.newCodingIn(dir)
  }, [actions, backend])

  const commands = useMemo(
    () => ({
      'content.new': onNew,
      'view.find': () => useSessionSidebarUi.getState().openSearch(),
      'expose.pin': () => {
        const { activeId: id } = useSessionSidebarUi.getState()
        const card = id ? backend.store.getState().cards.get(primarySessionIdOf(id)) : undefined
        if (card && card.kind !== 'project') void actions.togglePin(card)
      },
    }),
    [actions, backend, onNew],
  )

  const onTreeFocus = (e: ReactFocusEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || !e.currentTarget.matches(':focus-visible')) return
    const ui = useSessionSidebarUi.getState()
    const node = [ui.activeId, selectedId].map((id) => nodes.find((one) => one.id === id)).find(Boolean) ?? nodes[0]
    if (node) ui.setActive(node.id, true)
  }

  const onTreeBlur = (e: ReactFocusEvent<HTMLDivElement>) => {
    const ui = useSessionSidebarUi.getState()
    if (e.target === e.currentTarget && ui.focusVisible) ui.setActive(ui.activeId, false)
  }

  const onTreeKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || isTypingTarget(e.target)) return
    const treeEl = activeTree.current
    if (!treeEl || !(e.target instanceof Node) || !treeEl.contains(e.target)) return
    const ui = useSessionSidebarUi.getState()
    const index = activeNode ? nodes.indexOf(activeNode) : -1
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
      else if (nodes.some((node) => node.id === activeNode.head)) ui.setActive(activeNode.head, true)
      return
    }
    if (intent === 'enter') {
      e.preventDefault()
      if (activeNode.kind === 'head') toggleHead(activeNode.id)
      else if (activeNode.kind === 'more') ui.loadMore(activeNode.head)
      else if (activeNode.kind === 'new-automation') openNewAutomation()
      else enterRow(activeNode.id)
    }
  }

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
  const sectionOfRow = useMemo(() => {
    const map = new Map<string, string>()
    const put = (row: SidebarRow, head: string) => {
      for (const id of rowMembersOf(row)) map.set(id, head)
    }
    for (const section of chat) for (const row of section.rows) put(row, chatHeadId(section.id))
    for (const row of projects) map.set(row.id, PROJECTS_HEAD_ID)
    for (const row of recent) put(row, RECENT_LIST_ID)
    for (const group of coding) {
      const head = dirHeadId(group.dir)
      for (const row of group.rows) put(row, head)
    }
    if (automated.kind === 'rows') for (const row of automated.rows) put(row, AUTOMATIONS_HEAD_ID)
    return map
  }, [chat, projects, recent, coding, automated])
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
  const draggedDir = useRef(false)
  const dirReorder = useListReorder({
    ids: dirOrder,
    disabled: codingOrder !== 'dir' || query.trim() !== '' || dirOrder.length < 2,
    onMove: (dir, to) => {
      const next = dirOrder.filter((path) => path !== dir)
      next.splice(to, 0, dir)
      draggedDir.current = true
      const ui = useSessionSidebarUi.getState()
      ui.closePreviews()
      ui.rememberDirOrder(spaceId, next)
    },
    labels: {
      handle: (_index, dir) => dirHeadOf(dir).name,
      moved: (_from, to, dir) => t('sessionSidebar.dirMoved', { name: dirHeadOf(dir).name, at: to + 1 }),
    },
  })
  const setCodingTree = dirReorder.listProps.ref
  useLayoutEffect(() => {
    setCodingTree(codingTreeRef.current)
    return () => setCodingTree(null)
  }, [setCodingTree])
  const onNewHere = useCallback((dir: string) => void actions.newCodingIn(dir), [actions])

  const menuCard = menu?.kind === 'row' ? cards.get(menu.id) : undefined
  const menuPair = menuCard ? pairsByMember.get(menuCard.id) : undefined
  const moveCard = dialog?.kind === 'move' ? cards.get(dialog.id) : undefined
  const dialogDirs = useMemo(
    () => (moveCard ? dirOrder.filter((dir) => dir !== moveCard.workdir) : dirOrder),
    [dirOrder, moveCard],
  )
  const recentDirs = useMemo(
    () => (newMenuOpen && listedDirs ? dirsByRecentUse(listedDirs, cards.values()) : []),
    [newMenuOpen, listedDirs, cards],
  )

  const confirm = useConfirm()
  const removeAutomation = useRemoveAutomation(confirm)
  const menuAutomation = menuCard ? automationById.get(menuCard.id) : undefined
  const automationMenu = (automation: AutomationView) => ({
    paused: automation.paused,
    runNow: () => {
      void automationsBackend()?.runNow.run({ sessionId: automation.sessionId })
      enterRow(automation.sessionId)
    },
    togglePause: () => void automationsBackend()?.update.run({ sessionId: automation.sessionId, paused: !automation.paused }),
    remove: () => void removeAutomation(automation.sessionId),
  })
  const automationList = automated.kind === 'hidden' ? null : (
    <AutomationSectionView
      section={automated}
      byId={automationById}
      collapsed={Boolean(collapsed[AUTOMATIONS_HEAD_ID])}
      cap={capOf(AUTOMATIONS_HEAD_ID)}
      kept={keptOf(AUTOMATIONS_HEAD_ID)}
      selected={selectedId}
      onLoadMore={loadMore}
      headActive={keyboardActive === AUTOMATIONS_HEAD_ID}
      newActive={keyboardActive === NEW_AUTOMATION_NODE_ID}
      onToggle={onToggleHead}
      hands={rowHands}
      flags={flagsFor(AUTOMATIONS_HEAD_ID)}
    />
  )

  const showAddDir = canRunClientActions()
  const listQuery = query.trim()
  const newHint = useComboHint('content.new')
  const findHint = useComboHint('view.find')

  return (
    <FocusScope scope="expose" rootRef={rootRef} restingTarget={restingTarget} onEscape={onEscape} commands={commands}>
      {({ scopeProps, activate }) => (
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions
        <div {...scopeProps} className={s.view} onKeyDown={onTreeKey} data-testid="session-sidebar" data-mode={mode} data-tip-land="right">
          <SidebarRetract />
          <div className={s.toolbar} data-testid="session-toolbar">
            <WorkspaceTitle />
            {mode === 'coding' && <CodingOrderMenu />}
            <SessionModeTabs />
          </div>
          {/*
           * **入口一排**(2026-12-25 卡片分层样稿):一颗强调色的「新对话 / 新会话」主按钮占满一行,
           * 右边两颗方钮(添加目录、搜索)。从前是三行一样重的文字行,和下面的会话行长得一样,看不出哪个是主角。
           * 搜索开着(或留着一个过滤词)时,输入框在这一排下面展开 —— 还是原来那只 `NavFilter`。
           */}
          <div className={s.nav} data-testid="expose-nav">
            <div className={s.entryBar}>
              <Button
                variant="primary"
                size="md"
                className={s.newButton}
                ref={mode === 'coding' ? newRowRef : undefined}
                data-testid={mode === 'chat' ? 'expose-new-session' : 'expose-new-coding-session'}
                aria-haspopup={mode === 'coding' && dirOrder.length === 0 ? 'menu' : undefined}
                aria-expanded={mode === 'coding' && dirOrder.length === 0 ? newMenuOpen : undefined}
                onClick={onNew}
              >
                <SquarePen strokeWidth={2} aria-hidden="true" data-icon="inline-start" />
                <span className={s.newLabel}>{t(mode === 'chat' ? 'sessionSidebar.newChat' : 'sessionSidebar.newSession')}</span>
                {newHint ? <span className={s.newHint}>{newHint}</span> : null}
              </Button>
              {mode === 'coding' && showAddDir && (
                <IconButton
                  icon={FolderPlus}
                  size="md"
                  className={s.entryTool}
                  label={t('sessionSidebar.addDir')}
                  testId="session-sidebar-add-dir"
                  onClick={() => void actions.pickAndAddDir(spaceId)}
                />
              )}
              {!searching && !query && (
                <IconButton
                  icon={Search}
                  size="md"
                  className={s.entryTool}
                  label={t('sessionSidebar.search')}
                  testId="expose-search-row"
                  onClick={() => useSessionSidebarUi.getState().openSearch()}
                />
              )}
            </div>
            {(searching || query) && (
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
                const first = nodes[0]
                if (!first) return
                useSessionSidebarUi.getState().setActive(first.id, true)
                activate('programmatic')
              }}
            />
            )}
          </div>
          {error && cards.size > 0 && <ListErrorLine error={error} />}
          <AttentionCard items={attentionShown} total={attentionNeeds.length} t={t} onEnter={enterRow} />
          <div className={s.lists}>
            <SidebarTree
              mode="chat"
              shown={mode === 'chat'}
              treeRef={chatTreeRef}
              orderKey={chatOrderKey}
              activeId={mode === 'chat' ? keyboardActive : null}
              onPointerOver={onTreePointerOver}
              onFocus={onTreeFocus}
              onBlur={onTreeBlur}
              label={t('sessionSidebar.modeChat')}
            >
              {automationList}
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
              draggedRef={draggedDir}
              activeId={mode === 'coding' ? keyboardActive : null}
              onPointerOver={onTreePointerOver}
              onFocus={onTreeFocus}
              onBlur={onTreeBlur}
              label={t('sessionSidebar.modeCoding')}
            >
              {automationList}
              {projects.length > 0 || recent.length > 0 || coding.length > 0 ? (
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
                  {recent.length > 0 && (
                    <RecentListView
                      rows={recent}
                      cap={capOf(RECENT_LIST_ID)}
                      onLoadMore={loadMore}
                      hands={rowHands}
                      flags={flagsFor(RECENT_LIST_ID)}
                    />
                  )}
                  {coding.map((group) => (
                    <DirGroupView
                      key={group.dir}
                      group={group}
                      itemProps={dirReorder.itemProps}
                      pressProps={dirReorder.pressProps}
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
                  empty={listQuery ? t('sessionSidebar.noMatchCoding', { query: listQuery }) : t(codingOrder === 'dir' ? 'sessionSidebar.emptyCoding' : 'sessionSidebar.emptyCodingSessions')}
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
                automation: menuAutomation ? automationMenu(menuAutomation) : undefined,
                unmerge: menuPair ? () => unmergeSessionPair(menuPair.refId) : undefined,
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

function domIdOfNodeId(id: string): string {
  if (id.startsWith('more:')) return `expose-more-${id.slice('more:'.length)}`
  if (isHeadId(id)) return `expose-section-${id}`
  return `expose-row-${id}`
}

function SidebarTree({
  mode,
  shown,
  treeRef,
  orderKey,
  draggedRef,
  activeId,
  label,
  onPointerOver,
  onFocus,
  onBlur,
  children,
}: {
  mode: SidebarMode
  shown: boolean
  treeRef: RefObject<HTMLDivElement | null>
  orderKey: string
  draggedRef?: RefObject<boolean>
  activeId: string | null
  label: string
  onPointerOver: (e: ReactPointerEvent<HTMLElement>) => void
  onFocus: (e: ReactFocusEvent<HTMLDivElement>) => void
  onBlur: (e: ReactFocusEvent<HTMLDivElement>) => void
  children: ReactNode
}) {
  const activeDom = activeId === null ? undefined : domIdOfNodeId(activeId)
  const listRef = useRef<HTMLDivElement>(null)
  useWarmHiddenList(listRef, shown, orderKey)
  const hoverVeil = useRef<HTMLDivElement>(null)
  const lastHoverRow = useRef<Element | null>(null)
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
      if (rect.width === 0 || rect.height === 0) {
        veil.removeAttribute('data-on')
        return
      }
      const wasOn = veil.hasAttribute('data-on')
      const snap = instant || !wasOn
      if (snap) veil.style.transition = 'none'
      const top = Math.round(rect.top - tree.getBoundingClientRect().top + tree.scrollTop)
      veil.style.transform = `translate3d(0, ${top}px, 0)`
      veil.style.height = `${Math.round(rect.height)}px`
      if (snap) {
        void veil.offsetHeight
        veil.style.transition = ''
      }
      veil.setAttribute('data-on', '')
    },
    [treeRef],
  )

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
    if (draggedRef?.current) {
      draggedRef.current = false
      return
    }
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
  }, [orderKey, draggedRef, treeRef, moveHoverVeil])

  const handlePointerOver = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      onPointerOver(e)
      const row = (e.target as HTMLElement | null)?.closest?.('[role="treeitem"]')
      const veil = hoverVeil.current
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
        data-list-reorder={draggedRef ? '' : undefined}
        data-focus-ring="none"
        className={tree.tree}
        role="tree"
        tabIndex={0}
        aria-label={label}
        aria-activedescendant={activeDom}
        onFocus={onFocus}
        onBlur={onBlur}
        onPointerOver={handlePointerOver}
        onPointerLeave={handlePointerLeave}
      >
        <div ref={hoverVeil} className={s.hoverVeil} aria-hidden="true" data-hover-veil="" />
        {children}
      </div>
    </div>
  )
}

const MoreRow = memo(function MoreRow({
  head,
  rest,
  onLoadMore,
}: {
  head: string
  rest: number
  onLoadMore: (head: string) => void
}) {
  const t = useT()
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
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

type RowMark = { readonly icon: LucideIcon; readonly tone: 'faint' | 'strong'; readonly label?: string }
type RowLight = { readonly tone: 'warn' | 'bad'; readonly label: string }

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

interface RowFlags {
  readonly now: number
  readonly selectedId: string | null
  readonly activeId: string | null
  readonly renamingId: string | null
  readonly menuRowId: string | null
}

function rowViewOf(row: SidebarRow, sectioned: boolean, hands: RowHands, flags: RowFlags, level: 1 | 2 = 2) {
  return (
    <SidebarRowView
      level={level}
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
  cap: number
  kept: ReadonlySet<string>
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
          {rows.map((row) => rowViewOf(row, section.id !== 'pinned', hands, flags))}
          {!collapsed && rows.length < section.rows.length && (
            <MoreRow head={headId} rest={section.rows.length - rows.length} onLoadMore={onLoadMore} />
          )}
        </div>
      )}
    </div>
  )
})

const RecentListView = memo(function RecentListView({
  rows,
  cap,
  onLoadMore,
  hands,
  flags,
}: {
  rows: readonly SidebarRow[]
  cap: number
  onLoadMore: (head: string) => void
  hands: RowHands
  flags: RowFlags
}) {
  const shown = rows.slice(0, cap)
  return (
    <div className={tree.section} role="none">
      {shown.map((row) => rowViewOf(row, false, hands, flags, 1))}
      {shown.length < rows.length && <MoreRow head={RECENT_LIST_ID} rest={rows.length - shown.length} onLoadMore={onLoadMore} />}
    </div>
  )
})

const DirGroupView = memo(function DirGroupView({
  group,
  itemProps,
  pressProps,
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
  itemProps: ListReorder['itemProps']
  pressProps: ListReorder['pressProps']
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
  const rows = shownRows(group.rows, collapsed, { cap, kept, selected })
  const hover = usePreviewHover(headActive)
  const recent = hover.anchor ? latestRowOf(group.rows) : null
  return (
    <div className={tree.section} data-dir={group.dir} {...itemProps(group.dir)}>
      <SectionHead
        id={headId}
        label={{ kind: 'text', text: head.parent ? `${head.name}  ${head.parent}` : head.name }}
        expanded={!collapsed}
        active={headActive}
        onToggle={onToggle}
        caret="after-label"
        icon={Folder}
        count={group.rows.length}
        actionsShown={empty}
        onHoverStart={hover.onHoverStart}
        onHoverEnd={hover.onHoverEnd}
        press={pressProps(group.dir)}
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
        <div className={`${tree.group} ${s.dirRows}`} role="group" aria-labelledby={`expose-section-${headId}`}>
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

const AutomationSectionView = memo(function AutomationSectionView({
  section,
  byId,
  collapsed,
  cap,
  kept,
  selected,
  onLoadMore,
  headActive,
  newActive,
  onToggle,
  hands,
  flags,
}: {
  section: Exclude<AutomationSection, { readonly kind: 'hidden' }>
  byId: ReadonlyMap<string, AutomationView>
  collapsed: boolean
  cap: number
  kept: ReadonlySet<string>
  selected: string | null
  onLoadMore: (head: string) => void
  headActive: boolean
  newActive: boolean
  onToggle: (headId: string) => void
  hands: RowHands
  flags: RowFlags
}) {
  const { t } = hands
  const all = section.kind === 'rows' ? section.rows : NO_ROWS
  const rows = shownRows(all, collapsed, { cap, kept, selected })
  /* 行尾那句「下一个 18:00」:没暂停、排得出下一次的自动化里最早的那一个(样稿)。 */
  const soonest = all
    .map((row) => byId.get(row.id))
    .filter((one): one is AutomationView => one !== undefined && !one.paused && one.nextAt !== null)
    .sort((a, b) => (a.nextAt ?? 0) - (b.nextAt ?? 0))[0]
  const nextHint = soonest ? t('sessionSidebar.automationNext', { time: nextShort(soonest, flags.now, t) }) : undefined
  return (
    <div className={tree.section} data-apart="" data-testid="session-sidebar-automations">
      <SectionHead
        id={AUTOMATIONS_HEAD_ID}
        icon={CalendarClock}
        label={{ kind: 'key', key: 'automation.section' }}
        expanded={!collapsed}
        active={headActive}
        onToggle={onToggle}
        caret="after-label"
        boxed
        count={section.kind === 'rows' ? all.length : undefined}
        hint={nextHint}
        actions={section.kind === 'rows' ? <IconButton icon={Plus} size="xs" tabIndex={-1} label={t('automation.new')} testId="automation-new" onClick={openNewAutomation} /> : undefined}
      />
      {section.kind === 'empty' && !collapsed && (
        <div className={tree.group} role="group" aria-labelledby={`expose-section-${AUTOMATIONS_HEAD_ID}`}>
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus */}
          <div
            role="treeitem"
            id={domIdOfNodeId(NEW_AUTOMATION_NODE_ID)}
            className={s.newAutomation}
            data-active={newActive ? 'true' : undefined}
            data-focus-ring="active"
            data-testid="automation-new"
            aria-level={2}
            aria-selected={false}
            onClick={openNewAutomation}
          >
            <Plus className={s.newAutomationGlyph} strokeWidth={1.75} aria-hidden="true" />
            <span className={s.newAutomationLabel}>{t('automation.new')}</span>
          </div>
        </div>
      )}
      {rows.length > 0 && (
        <div className={tree.group} role="group" aria-labelledby={`expose-section-${AUTOMATIONS_HEAD_ID}`}>
          {rows.map((row) => {
            const automation = byId.get(row.id)
            return (
              <SidebarRowView
                key={row.id}
                rowId={row.id}
                card={row.card}
                mark={AUTOMATION_MARK}
                time={automation ? nextShort(automation, flags.now, t) : ''}
                activeTime={formatRelativeTime(rowTimeLabel(activityOf(row.card), flags.now, false), t)}
                light={null}
                current={rowContainsSession(row, flags.selectedId)}
                active={flags.activeId === row.id}
                menuOpen={rowContainsSession(row, flags.menuRowId)}
                renaming={rowContainsSession(row, flags.renamingId)}
                hands={hands}
              />
            )
          })}
          {!collapsed && rows.length < all.length && <MoreRow head={AUTOMATIONS_HEAD_ID} rest={all.length - rows.length} onLoadMore={onLoadMore} />}
        </div>
      )}
    </div>
  )
})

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
    <div className={tree.section} data-apart="" data-testid="session-sidebar-projects">
      <SectionHead
        id={PROJECTS_HEAD_ID}
        icon={Layers}
        label={{ kind: 'key', key: 'sessionSidebar.sectionProjects' }}
        expanded={!collapsed}
        active={headActive}
        onToggle={onToggle}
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

const NEW_MENU_PROJECT_DIRS = 3

const SidebarRowView = memo(function SidebarRowView({
  rowId,
  card,
  pair,
  mark: ownMark,
  time,
  activeTime = time,
  light,
  current,
  active,
  menuOpen,
  renaming,
  hands,
  level = 2,
}: {
  level?: 1 | 2
  rowId: string
  card: SidebarCard
  pair?: { readonly refId: string; readonly other: SidebarCard }
  mark?: RowMark
  time: string
  activeTime?: string
  light: ProjectLight | null
  current: boolean
  active: boolean
  menuOpen: boolean
  renaming: boolean
  hands: RowHands
}) {
  const { t } = hands
  const project = card.kind === 'project'
  const title = pair ? `${titleOf(card, t)}${PAIR_JOIN}${titleOf(pair.other, t)}` : titleOf(card, t)
  const mark = ownMark ?? (project
    ? hands.projectMark
    : card.kind === 'chat'
      ? CHAT_MARK
      : card.pinned
        ? PINNED_MARK
        : CODING_MARK)
  const tip = undefined
  const presence = usePresenceOf(card.id)
  const { anchor, onHoverStart, onHoverEnd, onPreviewEnter, onPress } = usePreviewHover(active)
  const onPointerDown = (id: string, event: ReactPointerEvent<HTMLElement>) => {
    onPress()
    hands.onDragPointerDown(id, event)
  }
  return (
    <>
    <SessionRow
      id={rowId}
      sessionId={card.id}
      title={title}
      splitTitle={pair ? { left: titleOf(card, t), right: titleOf(pair.other, t) } : undefined}
      providerId={null}
      splitRightProvider={pair ? (pair.other.providerId ?? null) : null}
      presence={project ? null : presence}
      kind="chat"
      projectName={null}
      query={hands.query}
      depth={0}
      level={level}
      expandable={false}
      expanded={false}
      current={current}
      openState={null}
      active={active}
      menuOpen={menuOpen}
      renaming={renaming}
      showProject={false}
      time={time}
      timeShown={ownMark !== undefined}
      t={t}
      onEnter={hands.onEnter}
      onToggleRoom={noop}
      onDragPointerDown={onPointerDown}
      onRestore={noop}
      onMenu={project ? undefined : hands.onMenu}
      onRenameCommit={hands.onRenameCommit}
      onRenameCancel={hands.onRenameCancel}
      mark={mark}
      light={light ? hands.lights[light] : null}
      titleFaint={pair ? false : card.title === null}
      tip={tip}
      quiet={!project && !ownMark && !card.pinned && !pair}
      onHoverStart={onHoverStart}
      onHoverEnd={onHoverEnd}
    />
    {!menuOpen && !project && (
    <SessionPreview
      card={card}
      presence={presence}
      anchor={anchor}
      time={activeTime}
      onEnter={onPreviewEnter}
      onLeave={onHoverEnd}
    />
    )}
    </>
  )
})
