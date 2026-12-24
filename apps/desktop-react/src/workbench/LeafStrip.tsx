import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'
import { Tabs } from '../ui/Tabs'
import { Field, useFieldControlProps } from '../ui/Field'
import { Input } from '../ui/Input'
import { useInlineEdit } from '../ui/inline-edit'
import { renderTitleTip } from '../content/title-tip'
import { useHomeDir } from '../data/home-dir'
import { focusIntoRef } from './focus-into'
import { useWorkbenchStore } from './store'
import { allTabsIn } from './tree'
import { useLiveTitleStore } from '../stage/live-title'
import { useT } from '../i18n'
import { contentKindOf, mayCloseContent, parseRefId, partsOfContent, refId, renamerOf } from './kinds'
import { useRenamingTab, useTabRename } from './tab-rename'
import type { LiveTitle } from '../stage/live-title'
import type { TabFace, TabSpec } from '../ui/Tabs'
import type { ContentRef } from './kinds'
import s from './LeafStrip.module.css'

interface LeafStripProps {
  header?: ReactNode
  lead?: ReactNode
  shelf?: boolean
  titleRow?: 'lead' | 'beside'
  panel?: boolean
  grab?: boolean
  tabs: readonly TabSpec[]
  activeId: string | null
  label: string
  actions?: ReactNode
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onTabPointerDown?: (id: string, e: ReactPointerEvent<HTMLElement>) => void
  onTabMenu?: (id: string, at: { x: number; y: number }) => void
  onChromeContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void
  onChromePointerDown?: (e: ReactPointerEvent<HTMLElement>) => void
  chromeId?: string
  headerTabId?: string
  face?: TabFace
  testId?: string
}

export function LeafStrip({
  header,
  lead,
  shelf = false,
  titleRow,
  panel = false,
  grab = false,
  tabs,
  activeId,
  label,
  actions,
  onSelect,
  onClose,
  onTabPointerDown,
  onTabMenu,
  onChromePointerDown,
  onChromeContextMenu,
  chromeId,
  headerTabId,
  face,
  testId,
}: LeafStripProps) {
  const select = useSelectIntoContent(activeId, onSelect)
  const chromeRef = useRef<HTMLDivElement>(null)
  const renaming = useRenamingTab(chromeId)
  const onTabRename = useCallback(
    (id: string) => {
      if (chromeId) useTabRename.getState().start(chromeId, id)
    },
    [chromeId],
  )
  const onTabDown = useCallback(
    (id: string, e: ReactPointerEvent<HTMLElement>) => {
      if (e.button === 0) select(id)
      onTabPointerDown?.(id, e)
    },
    [onTabPointerDown, select],
  )
  const headerTab = header
    ? (tabs.find((tab) => tab.id === headerTabId) ?? tabs.find((tab) => tab.id === activeId) ?? tabs[0])
    : undefined
  const restTabs = headerTab && tabs.length === 1 ? [] : tabs
  const restActiveId = activeId
  return (
    <div
      ref={chromeRef}
      className={s.chrome}
      data-pane-chrome={chromeId}
      data-testid={testId}
      data-single={tabs.length <= 1 || undefined}
      data-panel={panel || undefined}
      data-shelf-strip={shelf || undefined}
      data-title-row={titleRow}
      onPointerDown={onChromePointerDown}
      onContextMenu={onChromeContextMenu}
    >
      {header && (
        <div
          className={s.header}
          data-strip-header=""
          data-strip-pinned={restTabs.length > 0 ? '' : undefined}
          data-tab-id={restTabs.length === 0 ? headerTab?.id : undefined}
          data-tab-slots={headerTab?.slots && headerTab.slots > 1 ? String(headerTab.slots) : undefined}
          onPointerDown={(event) => {
            if (!headerTab || !(event.target instanceof Element)) return
            if (!grab && !event.target.closest('[data-strip-grab]')) return
            event.stopPropagation()
            onTabPointerDown?.(headerTab.id, event)
          }}
        >
          {header}
        </div>
      )}
      {lead && <div className={s.lead}>{lead}</div>}
      {restTabs.length > 0 && (
      <div className={s.tabs}>
        <Tabs
          items={restTabs as TabSpec[]}
          activeId={restActiveId}
          label={label}
          look="soft"
          face={face}
          onSelect={select}
          onClose={onClose}
          onTabPointerDown={onTabDown}
          onTabMenu={onTabMenu}
          onTabRename={chromeId ? onTabRename : undefined}
        />
      </div>
      )}
      {renaming && chromeId && tabs.some((tab) => tab.id === renaming) && (
        <TabRename
          key={renaming}
          id={renaming}
          label={tabs.find((tab) => tab.id === renaming)?.label ?? ''}
          chromeRef={chromeRef}
        />
      )}
      {actions && <span className={s.actions}>{actions}</span>}
    </div>
  )
}

function TabRename({
  id,
  label,
  chromeRef,
}: {
  id: string
  label: string
  chromeRef: RefObject<HTMLDivElement | null>
}) {
  const t = useT()
  const [draft, setDraft] = useState(label)
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const [font, setFont] = useState<CSSProperties | null>(null)
  useLayoutEffect(() => {
    const chrome = chromeRef.current
    const tab = chrome?.querySelector(`[data-tab-id="${id.replace(/["\\]/g, '\\$&')}"]`)
    if (!chrome || !(tab instanceof HTMLElement)) return
    const c = chrome.getBoundingClientRect()
    const labelEl = tab.querySelector<HTMLElement>('[data-tab-label]')
    const labelRect = labelEl?.getBoundingClientRect() ?? null
    const target = labelEl && labelRect && labelRect.width > 0 && labelRect.height > 0 ? labelEl : tab
    const r = target.getBoundingClientRect()
    const glyphs = document.createRange()
    glyphs.selectNodeContents(target)
    const g = typeof glyphs.getBoundingClientRect === 'function' ? glyphs.getBoundingClientRect() : null
    const line = target === labelEl && g && g.height > 0 ? g : r
    setBox({ left: r.left - c.left, top: line.top - c.top, width: r.width, height: line.height })
    const cs = getComputedStyle(target)
    setFont({
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      lineHeight: `${line.height}px`,
      letterSpacing: cs.letterSpacing,
      fontFamily: cs.fontFamily,
      fontStyle: cs.fontStyle,
      color: cs.color,
    })
    tab.setAttribute('data-tab-renaming', '')
    return () => tab.removeAttribute('data-tab-renaming')
  }, [chromeRef, id])
  const stop = () => useTabRename.getState().stop()
  const commit = () => {
    const name = draft.trim()
    const ref = parseRefId(id)
    const renamer = ref ? renamerOf(ref) : null
    if (ref && renamer && name && name !== label) void renamer.commit(ref, name)
    stop()
  }
  if (!box) return null
  return (
    <div className={s.rename} style={box} data-tab-rename="">
      <Field label={t('workbench.renameLabel')} labelHidden layout="inline" size="sm">
        <TabRenameInput
          value={draft}
          onChange={setDraft}
          onCommit={commit}
          onCancel={stop}
          placeholder={label}
          style={font ?? undefined}
        />
      </Field>
    </div>
  )
}

function TabRenameInput({
  value,
  onChange,
  onCommit,
  onCancel,
  placeholder,
  style,
}: {
  value: string
  onChange: (v: string) => void
  onCommit: () => void
  onCancel: () => void
  placeholder: string
  style?: CSSProperties
}) {
  const field = useFieldControlProps()
  const edit = useInlineEdit({ controlId: field.id, onCommit, onCancel, cancelOnBlur: true, blurGraceMs: 400, selectOnFocus: false })
  return (
    <Input
      {...field}
      {...edit}
      size="sm"
      variant="line"
      value={value}
      onValueChange={onChange}
      placeholder={placeholder}
      data-testid="tab-rename-input"
      className={s.renameInput}
      style={style}
    />
  )
}

function useSelectIntoContent(
  activeId: string | null,
  onSelect: (id: string) => void,
): (id: string) => void {
  const wanted = useRef<string | null>(null)
  const select = useCallback(
    (id: string) => {
      onSelect(id)
      if (id === activeId) {
        focusIntoRef(id)
        return
      }
      wanted.current = id
    },
    [activeId, onSelect],
  )
  useEffect(() => {
    if (wanted.current === null || wanted.current !== activeId) return
    wanted.current = null
    focusIntoRef(activeId)
  }, [activeId])
  return select
}

export function tabSpecOf(
  ref: ContentRef,
  titles: Record<string, LiveTitle>,
  opts: {
    closable?: boolean
    home?: boolean
    preview?: string
    homeDir?: string | null
    renamable?: boolean
    open?: readonly ContentRef[]
  } = {},
): TabSpec {
  const id = refId(ref)
  const kind = contentKindOf(ref.kind)
  const live = titles[id]
  const still = kind?.title(ref)
  return {
    id,
    label: kind?.tabTitle?.(ref, opts.open ?? []) ?? live?.text ?? still?.text ?? ref.key,
    crumb: live?.crumb ?? kind?.tabCrumb?.(ref),
    crumbAction: live?.crumbAction,
    icon: kind?.icon(ref),
    iconNode: kind?.tabIcon?.(ref),
    full: kind?.tabFull === true,
    dirty: live?.dirty ?? still?.dirty ?? false,
    tip: renderTitleTip(live?.tip ?? still?.tip, opts.homeDir ?? null),
    closable: opts.closable ?? true,
    home: opts.home ?? false,
    slots: partsOfContent(ref)?.length ?? 1,
    wide: kind?.tabWide === true,
    preview: opts.preview,
    renamable: opts.renamable,
  }
}

export function SoloLeafStrip({
  contentRef,
  onClose,
  testId,
}: {
  contentRef: ContentRef
  onClose: () => void
  testId?: string
}) {
  const t = useT()
  const titles = useLiveTitleStore((st) => st.titles)
  const homeDir = useHomeDir()
  const id = refId(contentRef)
  const regions = useWorkbenchStore((st) => st.regions)
  const tabs = useMemo(
    () => [tabSpecOf(contentRef, titles, { homeDir, open: allTabsIn(regions) })],
    [contentRef, titles, homeDir, regions],
  )
  const close = useCallback(() => {
    void (async () => {
      if (await mayCloseContent(contentRef)) onClose()
    })()
  }, [contentRef, onClose])
  return (
    <LeafStrip
      tabs={tabs}
      activeId={id}
      label={t('workbench.leafTabs')}
      onSelect={() => {
      }}
      onClose={close}
      testId={testId}
    />
  )
}
