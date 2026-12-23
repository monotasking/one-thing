import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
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
import { ListErrorLine } from './Overview'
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
import { EntryKids, EntryRows } from '../../components/entries/EntryRows'
import { entryNodeId, isEntryNode, itemIdOfEntryNode } from '../../components/entries/entry-node'
import { openEntryMenu } from '../../components/entries/entry-menu'
import { useEntries } from '../../components/entries/use-entry'
import { pressStageItem } from '../../stage/entries'
import { provideNewSession } from '../new-session-hub'

const CHAT_SECTION_LABEL: Readonly<Record<ChatSectionId, MessageKey>> = {
  pinned: 'expose.sectionPinned',
  today: 'expose.sectionToday',
  yesterday: 'expose.sectionYesterday',
  earlier: 'sessionSidebar.sectionEarlier',
}

const CHAT_MARK = { icon: MessageSquare, tone: 'faint' } as const
const CODING_MARK = { icon: Terminal, tone: 'faint' } as const
const PINNED_MARK = { icon: Pin, tone: 'strong' } as const

const LIGHT_TONE: Readonly<Record<ProjectLight, 'warn' | 'bad'>> = { attention: 'warn', failed: 'warn' }
const LIGHT_LABEL: Readonly<Record<ProjectLight, MessageKey>> = {
  attention: 'sessionSidebar.lightAttention',
  failed: 'sessionSidebar.lightFailed',
}

const noop = () => undefined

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
  if (node.kind === 'entry') return `expose-entry-${itemIdOfEntryNode(node.id)}`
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
  const query = useSessionSidebarUi((st) => st.query)
  const searching = useSessionSidebarUi((st) => st.searching)
  const collapsed = useSessionSidebarUi((st) => st.collapsed)
  const renamingId = useSessionSidebarUi((st) => st.renamingId)
  const activeId = useSessionSidebarUi((st) => st.activeId)
  const focusVisible = useSessionSidebarUi((st) => st.focusVisible)
  const remembered = useSessionSidebarUi((st) => st.dirOrder[spaceId])
  const currentSessionId = useExposeStore((st) => st.currentSessionId)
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
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const newRowRef = useRef<HTMLButtonElement>(null)
  const newRowAnchor = useCallback(() => newRowRef.current?.getBoundingClientRect() ?? null, [])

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

  useEffect(() => {
    if (complete && listedDirs) useSessionSidebarUi.getState().rememberDirOrder(spaceId, dirOrder)
  }, [complete, listedDirs, spaceId, dirOrder])

  useEffect(() => {
    if (!currentSessionId) return
    const card = cards.get(currentSessionId)
    if (!card) return
    const of: SidebarMode | null = card.parentId !== null ? 'coding' : sidebarModeOf(card)
    if (of) useSessionSidebarUi.getState().rememberOpen(of, card.parentId ?? currentSessionId)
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
    for (const group of coding) map.set(dirHeadId(group.dir), group.rows)
    return map
  }, [chat, projects, coding])

  const keptStore = useSessionSidebarUi((st) => st.kept)
  const collapsedAt = useSessionSidebarUi((st) => st.collapsedAt)
  const more = useSessionSidebarUi((st) => st.more)
  const keptSets = useMemo(() => {
    const map = new Map<string, ReadonlySet<string>>()
    for (const [head, ids] of Object.entries(keptStore)) map.set(head, new Set(ids))
    return map
  }, [keptStore])
  const keptOf = (head: string): ReadonlySet<string> => keptSets.get(head) ?? NO_ROWS_KEPT
  const capOf = (head: string) => SECTION_ROWS * (1 + (more[head] ?? 0))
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

  const sessionEntries = useEntries('session')
  const entryKey = sessionEntries.map((item) => entryNodeId(item.id)).join('\u0000')
  const entriesUnder = useMemo(
    () => ({ rowOf: selectedId, ids: entryKey ? entryKey.split('\u0000') : [] }),
    [selectedId, entryKey],
  )
  const chatNodes = useMemo(
    () => visibleNodes('chat', chat, projects, coding, collapsed, windowOf, entriesUnder),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, projects, coding, collapsed, keptSets, more, entriesUnder],
  )
  const codingNodes = useMemo(
    () => visibleNodes('coding', chat, projects, coding, collapsed, windowOf, entriesUnder),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat, projects, coding, collapsed, keptSets, more, entriesUnder],
  )
  const nodes = mode === 'chat' ? chatNodes : codingNodes
  const entriesNested = nodes.some((node) => node.kind === 'entry')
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
  const startNew = useCallback(() => {
    const ui = useSessionSidebarUi.getState()
    if (ui.mode === 'chat') {
      void actions.newChat()
      return 'started'
    }
    const { cards: known } = backend.store.getState()
    const dir = newSessionDirOf(ui.lastOpen.coding ? known.get(ui.lastOpen.coding) : undefined, dirOrderRef.current)
    if (!dir) {
      setNewMenuOpen(true)
      return 'needs-dir'
    }
    void actions.newCodingIn(dir)
    return 'started'
  }, [actions, backend])
  const onNew = useCallback(() => void startNew(), [startNew])
  useEffect(() => provideNewSession(startNew), [startNew])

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
      if (activeNode.kind === 'entry') {
        openEntryMenu({ target: { kind: 'item', itemId: itemIdOfEntryNode(activeNode.id) }, ...point })
      } else if (activeNode.kind === 'head') {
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
      else ui.setActive(activeNode.kind === 'entry' ? activeNode.row : activeNode.head, true)
      return
    }
    if (intent === 'enter') {
      e.preventDefault()
      if (activeNode.kind === 'head') toggleHead(activeNode.id)
      else if (activeNode.kind === 'entry') pressStageItem(itemIdOfEntryNode(activeNode.id))
      else if (activeNode.kind === 'more') ui.loadMore(activeNode.head)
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
            <SessionModeTabs />
          </div>
          <div
            className={s.nav}
            data-testid="expose-nav"
            onPointerLeave={(e) => {
              e.currentTarget.querySelector<HTMLElement>('[data-nav-veil]')?.removeAttribute('data-on')
            }}
          >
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
                const first = nodes[0]
                if (!first) return
                useSessionSidebarUi.getState().setActive(first.id, true)
                activate('programmatic')
              }}
            />
            <EntryRows group="global" />
            {phase === 'ready' && !entriesNested && <EntryRows group="session" />}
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
              onFocus={onTreeFocus}
              onBlur={onTreeBlur}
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
              onFocus={onTreeFocus}
              onBlur={onTreeBlur}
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
  if (isHeadId(id)) return `expose-section-${id}`
  return isEntryNode(id) ? `expose-entry-${itemIdOfEntryNode(id)}` : `expose-row-${id}`
}

function SidebarTree({
  mode,
  shown,
  treeRef,
  orderKey,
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

function rowViewOf(row: SidebarRow, sectioned: boolean, hands: RowHands, flags: RowFlags) {
  const current = rowContainsSession(row, flags.selectedId)
  return (
    <Fragment key={row.id}>
      <SidebarRowView
        rowId={row.id}
        card={row.card}
        pair={row.pair}
        time={formatRelativeTime(rowTimeLabel(row.at, flags.now, sectioned), hands.t)}
        light={row.light}
        current={current}
        active={flags.activeId === row.id}
        menuOpen={rowContainsSession(row, flags.menuRowId)}
        renaming={rowContainsSession(row, flags.renamingId)}
        hands={hands}
      />
      {current && <EntryKids />}
    </Fragment>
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
  const rows = shownRows(group.rows, collapsed, { cap, kept, selected })
  const hover = usePreviewHover(headActive)
  const recent = hover.anchor ? latestRowOf(group.rows) : null
  return (
    <div className={tree.section} data-dir={group.dir}>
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
  time,
  light,
  current,
  active,
  menuOpen,
  renaming,
  hands,
}: {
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
  const title = pair ? `${titleOf(card, t)}${PAIR_JOIN}${titleOf(pair.other, t)}` : titleOf(card, t)
  const mark = project
    ? hands.projectMark
    : card.kind === 'chat'
      ? CHAT_MARK
      : card.pinned
        ? PINNED_MARK
        : CODING_MARK
  const tip = undefined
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
