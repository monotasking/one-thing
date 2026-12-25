import { memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { FocusScope } from '../focus/FocusScope'
import { useT } from '../i18n'
import {
  ContentSlotScope,
  claimContentSlot,
  registerContentHolder,
  releaseContentSlot,
  slotKeyOf,
  unregisterContentHolder,
} from './content-slots'
import { useFullSlot } from './full-slot'
import { useKeptContents } from './kept-contents'
import { centerStripOnTopBar } from './layout'
import { flattenContent, partsOfContent, refId, stripHeaderOf, stripHeaderPinnedOf } from './kinds'
import { LeafActions } from './LeafActions'
import { openLeafMenuAt } from './leaf-menu'
import { LeafStrip } from './LeafStrip'
import { useLeafCommands } from './leaf-commands'
import { useCloseLeafTab, useLeafTabSpecs } from './leaf-tabs'
import { CENTER_REGION } from './regions'
import { renderRef } from './render'
import { usePanelVisibility } from '../content/visibility'
import { regionOfLeafIn, useWorkbenchStore } from './store'
import { useTabDrag } from './useTabDrag'
import type { ContentRef } from './kinds'
import type { PaneLeafNode } from './tree'
import type { TabSpec } from '../ui/Tabs'
import s from './PaneLeaf.module.css'
import { PanelTitle } from '../components/PanelTitle'
import { entryTargetOf, PanelActions } from '../components/PanelActions'
import { openEntryMenu } from '../components/entries/entry-menu'
import { itemIdOfRef, itemNameKeyOf } from '../stage/entries'
import { findItem } from '../stage/items'

export interface PaneHostChrome {
  shelf?: boolean
  titleRow?: { lead: boolean; trailing?: ReactNode }
  hide?: () => void
  menuRows?: (done: () => void) => ReactNode
  onChromePointerDown?: (e: ReactPointerEvent<HTMLElement>) => void
}

export const PaneLeaf = memo(function PaneLeaf({
  leaf,
  host,
}: {
  leaf: PaneLeafNode
  host?: PaneHostChrome
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const focusLeafId = useWorkbenchStore((st) => st.focusLeafId)
  const setFocusLeaf = useWorkbenchStore((st) => st.setFocusLeaf)
  const region = useWorkbenchStore((st) => regionOfLeafIn(st.regions, leaf.id))
  const active = leaf.tabs[leaf.active] ?? null

  const kept = useKeptContents(leaf.id)
  const held = useMemo(() => {
    if (kept.length === 0) return leaf.tabs
    const seen = new Set(leaf.tabs.flatMap((ref) => flattenContent(ref)).map(refId))
    const extra = kept.filter((ref) => !seen.has(refId(ref)))
    return extra.length === 0 ? leaf.tabs : [...leaf.tabs, ...extra]
  }, [leaf.tabs, kept])
  const contents = useMemo(() => held.flatMap((ref) => flattenContent(ref)), [held])
  const liveIds = useMemo(
    () => new Set((active ? flattenContent(active) : []).map(refId)),
    [active],
  )
  const tabbedIds = useMemo(
    () => new Set(leaf.tabs.flatMap((ref) => flattenContent(ref)).map(refId)),
    [leaf.tabs],
  )
  const frames = useFrameOrder(held)
  const activeId = active ? refId(active) : null

  const centerOnTopBar = useWorkbenchStore((st) => centerStripOnTopBar(st.regions[CENTER_REGION]))
  const stripInLeaf = region !== CENTER_REGION || !centerOnTopBar
  const soleRef = leaf.tabs.length === 1 ? leaf.tabs[0] : null
  const soleHeader = stripInLeaf && soleRef && stripHeaderOf(soleRef) ? soleRef : null
  const pinnedHeader =
    stripInLeaf && !soleHeader
      ? (leaf.tabs.find((tab) => stripHeaderPinnedOf(tab) && stripHeaderOf(tab)) ?? null)
      : null
  const headerRef = soleHeader ?? pinnedHeader

  const hostShown = usePanelVisibility().visible

  const fullId = useWorkbenchStore((st) => (st.full ? refId(st.full.ref) : null))
  const mine = fullId !== null && active !== null && refId(active) === fullId
  const occluded = fullId !== null && !mine
  const slot = useFullSlot((st) => st.slot)

  const [holder] = useState(() => {
    const el = document.createElement('div')
    el.className = s.holder
    el.setAttribute('data-pane-holder', '')
    return el
  })
  const bodyRef = useRef<HTMLDivElement | null>(null)

  const mountBody = useCallback(
    (el: HTMLDivElement | null) => {
      bodyRef.current = el
      if (el && holder.parentNode === null) el.appendChild(holder)
    },
    [holder],
  )

  const toSlot = mine && slot !== null
  useLayoutEffect(() => {
    const target = toSlot ? slot : bodyRef.current
    if (!target) return
    if (holder.parentNode !== target) target.appendChild(holder)
  }, [holder, slot, toSlot])

  useLayoutEffect(() => () => holder.remove(), [holder])

  const leafKeys = useLeafCommands(leaf)
  const floating = host !== undefined && !host.shelf
  const headerOver = floating && soleRef !== null && findItem(itemIdOfRef(soleRef))?.headerOver === true

  return (
    <FocusScope scope="leaf" owner={leaf.id} rootRef={rootRef} commands={leafKeys} inert={occluded}>
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          className={s.leaf}
          data-pane-leaf={leaf.id}
          data-header-over={headerOver || undefined}
          data-pane-focus={focusLeafId === leaf.id || undefined}
          inert={occluded || undefined}
          onPointerDownCapture={() => setFocusLeaf(leaf.id)}
        >
          {stripInLeaf && <PaneLeafStrip leaf={leaf} host={host} headerRef={headerRef} />}

          <div className={s.body} data-pane-body={leaf.id} ref={mountBody} />
          {createPortal(
            <ContentSlotScope.Provider value={leaf.id}>
              {frames.map((ref) => (
                <PaneTabFrame key={refId(ref)} tabRef={ref} on={refId(ref) === activeId} hostShown={hostShown} />
              ))}
              {contents.map((ref) => (
                <PaneContentLayer
                  key={refId(ref)}
                  refKind={ref.kind}
                  refKey={ref.key}
                  on={liveIds.has(refId(ref))}
                  hostShown={hostShown}
                  tabbed={tabbedIds.has(refId(ref))}
                  headerInStrip={headerRef !== null && refId(headerRef) === refId(ref)}
                />
              ))}
            </ContentSlotScope.Provider>,
            holder,
          )}
        </div>
      )}
    </FocusScope>
  )
})

function shelfTabSpecs(tabs: readonly ContentRef[], specs: TabSpec[], t: ReturnType<typeof useT>): TabSpec[] {
  const keys = tabs.map(itemNameKeyOf)
  return specs.map((spec, index) => {
    const key = keys[index]
    if (!key || keys.indexOf(key) !== keys.lastIndexOf(key)) return spec
    return { ...spec, label: t(key), crumb: undefined, crumbAction: undefined, tip: spec.tip ?? (spec.label === t(key) ? undefined : spec.label) }
  })
}

const PaneLeafStrip = memo(function PaneLeafStrip({
  leaf,
  host,
  headerRef,
}: {
  leaf: PaneLeafNode
  host?: PaneHostChrome
  headerRef: ContentRef | null
}) {
  const t = useT()
  const activateTab = useWorkbenchStore((st) => st.activateTab)
  const specs = useLeafTabSpecs(leaf)
  const closeAt = useCloseLeafTab(leaf)
  const active = leaf.tabs[leaf.active] ?? null
  const onTabPointerDown = useTabDrag(leaf)
  const floating = host !== undefined && !host.shelf
  const shown = useMemo(() => (host?.shelf ? shelfTabSpecs(leaf.tabs, specs, t) : specs), [host, leaf.tabs, specs, t])

  const onSelect = useCallback(
    (id: string) => {
      const at = leaf.tabs.findIndex((ref) => refId(ref) === id)
      if (at >= 0) activateTab(leaf.id, at)
    },
    [activateTab, leaf.id, leaf.tabs],
  )
  const onClose = useCallback(
    (id: string) => {
      const at = leaf.tabs.findIndex((ref) => refId(ref) === id)
      if (at >= 0) void closeAt(at)
    },
    [closeAt, leaf.tabs],
  )
  const onTabMenu = useCallback(
    (id: string, at: { x: number; y: number }) => openLeafMenuAt(leaf.id, at, id),
    [leaf.id],
  )
  const onChromeContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      if (!host || !active || e.defaultPrevented) return
      e.preventDefault()
      if (host.shelf) {
        openLeafMenuAt(leaf.id, { x: e.clientX, y: e.clientY })
        return
      }
      openEntryMenu({ target: entryTargetOf(active), x: e.clientX, y: e.clientY })
    },
    [active, host, leaf.id],
  )

  const Header = headerRef ? stripHeaderOf(headerRef) : undefined
  const itemId = active ? itemIdOfRef(active) : null
  const item = findItem(itemId)
  const name = item ? t(item.titleKey) : null
  const sole = specs.length <= 1
  const label = specs[leaf.active]?.label ?? null
  const detail = sole && label !== name ? label : null
  const title = active && !Header ? <PanelTitle id={refId(active)} name={name} detail={detail} /> : undefined
  return (
    <LeafStrip
      header={Header && headerRef ? <Header contentRef={headerRef} /> : floating && sole ? title : undefined}
      lead={floating && !sole && name !== null ? title : undefined}
      tabs={shown}
      activeId={active ? refId(active) : null}
      label={t('workbench.leafTabs')}
      chromeId={leaf.id}
      headerTabId={headerRef ? refId(headerRef) : undefined}
      shelf={host?.shelf === true}
      titleRow={host?.titleRow ? (host.titleRow.lead ? 'lead' : 'beside') : undefined}
      face={host?.titleRow ? 'icon' : 'text'}
      panel={floating}
      grab={floating && !Header && host.onChromePointerDown === undefined}
      onSelect={onSelect}
      onClose={onClose}
      onTabPointerDown={onTabPointerDown}
      onTabMenu={onTabMenu}
      onChromePointerDown={host?.onChromePointerDown}
      onChromeContextMenu={onChromeContextMenu}
      actions={
        <>
          <LeafActions leaf={leaf} reach={!floating} hostRows={host?.menuRows} />
          {host?.titleRow?.trailing}
          {host && !host.titleRow && active && (
            <PanelActions contentRef={active} hide={host.hide} hideLook={host.shelf ? 'collapse' : 'close'} rows={host.menuRows} />
          )}
        </>
      }
    />
  )
})

const PaneContentLayer = memo(function PaneContentLayer({
  refKind,
  refKey,
  on,
  hostShown,
  tabbed,
  headerInStrip,
}: {
  refKind: string
  refKey: string
  headerInStrip: boolean
  on: boolean
  hostShown: boolean
  tabbed: boolean
}) {
  const id = `${refKind}:${refKey}`
  const contentRef = useMemo<ContentRef>(() => ({ kind: refKind, key: refKey }), [refKind, refKey])
  const shown = on && hostShown
  const visibility = useMemo(() => ({ visible: shown, interactive: shown, headerInStrip }), [shown, headerInStrip])
  const [holder] = useState(() => {
    const el = document.createElement('div')
    el.className = s.holder
    el.setAttribute('data-pane-content', '')
    return el
  })
  const slotKey = slotKeyOf(useContext(ContentSlotScope), id)
  const anchor = useCallback(
    (el: HTMLDivElement | null) => {
      if (el) registerContentHolder(slotKey, holder)
    },
    [slotKey, holder],
  )
  useLayoutEffect(() => () => void unregisterContentHolder(slotKey, holder), [slotKey, holder])
  return (
    <>
      <div ref={anchor} className={s.holder} />
      {createPortal(
        <FocusScope scope="leaf" inert={!on} owner={id}>
          {({ scopeProps }) => (
            <div
              {...scopeProps}
              className={on ? s.layer : `${s.layer} ${s.layerHidden}`}
              data-pane-tab={tabbed ? id : undefined}
              data-pane-kept={tabbed ? undefined : id}
              data-pane-on={on || undefined}
              inert={!on || undefined}
              aria-hidden={!on || undefined}
            >
              {renderRef(contentRef, visibility)}
            </div>
          )}
        </FocusScope>,
        holder,
      )}
    </>
  )
})

function useFrameOrder(tabs: readonly ContentRef[]): readonly ContentRef[] {
  const born = useRef<string[]>([])
  const byId = new Map(tabs.map((ref) => [refId(ref), ref]))
  const kept = born.current.filter((id) => byId.has(id))
  for (const id of byId.keys()) if (!kept.includes(id)) kept.push(id)
  born.current = kept
  return kept.map((id) => byId.get(id) as ContentRef)
}

const PaneTabFrame = memo(function PaneTabFrame({
  tabRef,
  on,
  hostShown,
}: {
  tabRef: ContentRef
  on: boolean
  hostShown: boolean
}) {
  const id = refId(tabRef)
  const parts = partsOfContent(tabRef)
  const shown = on && hostShown
  const visibility = useMemo(() => ({ visible: shown, interactive: shown }), [shown])
  return (
    <div
      className={on ? s.layer : `${s.layer} ${s.layerHidden}`}
      data-pane-frame={id}
      data-pane-on={on || undefined}
    >
      {parts
        ? renderRef(tabRef, visibility)
        : <ContentSlot id={id} />}
    </div>
  )
})

export function ContentSlot({ id, className }: { id: string; className?: string }) {
  const slotKey = slotKeyOf(useContext(ContentSlotScope), id)
  const mounted = useRef<HTMLDivElement | null>(null)
  const mount = useCallback(
    (el: HTMLDivElement | null) => {
      if (el) {
        mounted.current = el
        claimContentSlot(slotKey, el)
      } else if (mounted.current) {
        releaseContentSlot(slotKey, mounted.current)
        mounted.current = null
      }
    },
    [slotKey],
  )
  return <div ref={mount} className={className ?? s.slot} data-content-slot={id} />
}
