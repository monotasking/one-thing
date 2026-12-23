import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode, Ref } from 'react'
import { ChevronDown, Plus, Search, X, resolveIcon, type LucideIcon } from '../../components/icons'
import { ButtonBase } from '../../ui/ButtonBase'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu'
import { useT } from '../../i18n'
import { useAsyncPending } from '../../data/kernel'
import {
  CREATE_KEY,
  currentSessions,
  sessionMutation,
  useSessionsSource,
} from '../../data/sessions-source'
import { useFocusScope } from '../../focus/useFocusScope'
import { buildProjects } from '../projection'
import { exposeIntentOf } from '../keys'
import { buildScopeMenu, toScopeMenuProjects } from '../scope-menu'
import { projectScope, scopeId, scopeSpecOf, visibleScopes } from '../scopes'
import { useExposeStore } from '../store'
import { sessionRowIdsOf } from '../transitions'
import type { ProjectScope } from '../types'
import { AcpImportRow } from './AcpImportRow'
import s from './NavRows.module.css'
import { EntryRows } from '../../components/entries/EntryRows'

export function NavRows() {
  const t = useT()
  const query = useExposeStore((st) => st.query)
  const searching = useExposeStore((st) => st.searching)
  const scope = useExposeStore((st) => st.scope)
  const sessions = useSessionsSource((st) => st.sessions)
  const { activate } = useFocusScope()
  const creating = useAsyncPending(sessionMutation, CREATE_KEY)

  const table = useMemo(
    () => ({
      fixed: visibleScopes(sessions).map((item) => ({
        value: scopeId(item),
        label: t(scopeSpecOf(item).labelKey),
      })),
      projects: toScopeMenuProjects(buildProjects(sessions), (project) =>
        scopeId(projectScope(project.id)),
      ),
    }),
    [sessions, t],
  )
  const options = useMemo(() => [...table.fixed, ...table.projects], [table])

  const current = scopeId(scope)
  const scopeLabel = options.find((o) => o.value === current)?.label ?? t('expose.scopeAll')
  const ScopeIcon = resolveIcon(scopeSpecOf(scope).icon)

  const onPick = useCallback((value: string) => {
    const next: ProjectScope = value.startsWith('project:')
      ? projectScope(value.slice('project:'.length))
      : ({ kind: value } as ProjectScope)
    useExposeStore.getState().setScope(next)
  }, [])

  const onNew = useCallback(() => {
    if (creating) return
    const st = useExposeStore.getState()
    void st.newSession(st.scope.kind === 'project' ? st.scope.projectId : null)
  }, [creating])

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    const intent = exposeIntentOf(e.key)
    if (intent === 'move-down' || intent === 'move-up') {
      e.preventDefault()
      useExposeStore.getState().focusGrid()
      activate('programmatic')
      return
    }
    if (intent !== 'enter') return
    const st = useExposeStore.getState()
    const first = sessionRowIdsOf(st, { sessions: currentSessions(), now: Date.now() })[0]
    if (!first) return
    e.preventDefault()
    st.enterSession(first)
  }

  const prevSearching = useRef(searching)
  useEffect(() => {
    if (prevSearching.current === searching) return
    prevSearching.current = searching
    activate('programmatic')
  }, [searching, activate])

  const scopeRowRef = useRef<HTMLButtonElement>(null)
  const [scopeOpen, setScopeOpen] = useState(false)
  const scopeAnchor = useCallback(
    () => scopeRowRef.current?.getBoundingClientRect() ?? null,
    [],
  )

  const [scopeFilter, setScopeFilter] = useState('')
  const [olderOpen, setOlderOpen] = useState(false)
  const setScopeMenuOpen = useCallback((open: boolean) => {
    setScopeOpen(open)
    if (!open) {
      setScopeFilter('')
      setOlderOpen(false)
    }
  }, [])

  const menuModel = useMemo(
    () =>
      buildScopeMenu({
        fixed: table.fixed,
        projects: table.projects,
        query: scopeFilter,
        now: Date.now(),
        olderExpanded: olderOpen,
      }),
    [table, scopeFilter, olderOpen],
  )

  const newLabel = t('expose.newSession')

  return (
    <div className={s.nav} data-testid="expose-nav">
      <EntryRows group="global" />
      <EntryRows group="session" />
      <NavRow icon={Plus} label={newLabel} testId="expose-new-session" busy={creating} onClick={onNew} />

      <AcpImportRow />

      <NavFilter
        searching={searching}
        query={query}
        placeholder={t('expose.searchPlaceholder')}
        onOpen={() => useExposeStore.getState().openSearch()}
        onQuery={(value) => useExposeStore.getState().setQuery(value)}
        onKeyDown={onSearchKey}
      />

      <ButtonBase
        ref={scopeRowRef}
        className={`${s.row} ${s.scopeRow}`}
        data-testid="expose-scope-row"
        aria-haspopup="menu"
        aria-expanded={scopeOpen}
        onClick={() => setScopeMenuOpen(true)}
      >
        <ScopeIcon className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.label}>{scopeLabel}</span>
        <ChevronDown className={s.chev} strokeWidth={2} aria-hidden="true" />
      </ButtonBase>
      {scopeOpen && (
        <Menu
          x={0}
          y={0}
          anchor={scopeAnchor}
          anchorPlace="below-start"
          label={t('expose.scopeLabel')}
          onClose={() => setScopeMenuOpen(false)}
          header={
            menuModel.filterShown ? (
              <Input
                size="sm"
                data-expose-scope-filter=""
                value={scopeFilter}
                onValueChange={setScopeFilter}
                placeholder={t('expose.scopeFilterPlaceholder')}
                aria-label={t('expose.scopeFilterPlaceholder')}
              />
            ) : undefined
          }
          onEscape={() => {
            if (!scopeFilter) return false
            setScopeFilter('')
            return true
          }}
        >
          {menuModel.fixed.map((option) => (
            <MenuItem
              key={option.value}
              checked={option.value === current}
              onClick={() => {
                setScopeMenuOpen(false)
                onPick(option.value)
              }}
            >
              {option.label}
            </MenuItem>
          ))}
          {(menuModel.recent.length > 0 || menuModel.olderCount > 0) && <MenuSeparator />}
          {menuModel.recent.map((option) => (
            <MenuItem
              key={option.value}
              checked={option.value === current}
              onClick={() => {
                setScopeMenuOpen(false)
                onPick(option.value)
              }}
            >
              {option.label}
            </MenuItem>
          ))}
          {menuModel.olderCount > 0 && (
            <MenuItem onClick={() => setOlderOpen((on) => !on)}>
              {t('expose.scopeOlder', { n: menuModel.olderCount })}
            </MenuItem>
          )}
          {menuModel.older.map((option) => (
            <MenuItem
              key={option.value}
              checked={option.value === current}
              onClick={() => {
                setScopeMenuOpen(false)
                onPick(option.value)
              }}
            >
              {option.label}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  )
}

function placeNavVeil(e: ReactPointerEvent<HTMLElement>): void {
  const row = e.currentTarget
  const veil = row.closest('[data-testid="expose-nav"]')?.querySelector<HTMLElement>('[data-nav-veil]')
  if (!veil) return
  veil.style.transform = `translate3d(0, ${row.offsetTop}px, 0)`
  veil.style.height = `${row.offsetHeight}px`
  veil.setAttribute('data-on', '')
}

export function NavRow({
  icon: Icon,
  label,
  testId,
  busy,
  tone,
  hint,
  menuOpen,
  pressed,
  trail,
  buttonRef,
  onClick,
  onContextMenu,
  onPointerDown,
}: {
  icon: LucideIcon
  label: string
  testId: string
  busy?: boolean
  tone?: 'muted'
  hint?: ReactNode
  menuOpen?: boolean
  pressed?: boolean
  trail?: ReactNode
  buttonRef?: Ref<HTMLButtonElement>
  onClick: () => void
  onContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void
  onPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void
}) {
  return (
    <ButtonBase
      ref={buttonRef}
      className={s.row}
      data-testid={testId}
      data-tone={tone}
      aria-busy={busy || undefined}
      aria-haspopup={menuOpen === undefined ? undefined : 'menu'}
      aria-expanded={menuOpen}
      aria-pressed={pressed}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
      onPointerEnter={placeNavVeil}
    >
      <Icon className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
      <span className={s.label}>{label}</span>
      {hint ? <span className={s.hintSlot}>{hint}</span> : null}
      {trail}
    </ButtonBase>
  )
}

export function NavFilter({
  searching,
  query,
  placeholder,
  label,
  hint,
  size = 'md',
  onOpen,
  onQuery,
  onKeyDown,
}: {
  searching: boolean
  query: string
  placeholder: string
  label?: string
  hint?: ReactNode
  size?: 'sm' | 'md'
  onOpen: () => void
  onQuery: (value: string) => void
  onKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void
}) {
  const t = useT()
  if (searching) {
    return (
      <Input
        variant="bare"
        className={s.searchOpen}
        data-expose-search=""
        size={size}
        value={query}
        onValueChange={onQuery}
        onKeyDown={onKeyDown}
        prefix={<Search className={s.glyph} strokeWidth={1.75} aria-hidden="true" />}
        placeholder={placeholder}
        aria-label={t('expose.searchLabel')}
      />
    )
  }
  return (
    <div className={query ? s.keptRow : undefined}>
      <ButtonBase
        className={query ? s.keptMain : s.row}
        data-testid="expose-search-row"
        onPointerEnter={query ? undefined : placeNavVeil}
        onClick={onOpen}
      >
        <Search className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.label}>{query ? t('expose.filterChip', { query }) : (label ?? t('expose.searchRow'))}</span>
        {!query && hint ? <span className={s.hintSlot}>{hint}</span> : null}
      </ButtonBase>
      {query && (
        <IconButton
          icon={X}
          size="xs"
          tip={false}
          tabIndex={-1}
          testId="expose-filter-clear"
          label={t('expose.filterClear')}
          onClick={() => onQuery('')}
        />
      )}
    </div>
  )
}
