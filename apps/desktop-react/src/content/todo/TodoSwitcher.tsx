import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, Plus } from '../../components/icons'
import { useQueryHeld } from '../../data/kernel'
import { todoSearchFamily, type TodoNoteSummary, type TodoSearchHits } from '../../data/todo-source'
import { FocusScope } from '../../focus/FocusScope'
import { useT } from '../../i18n'
import { useListSelection } from '../../ui/a11y/list-selection'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '../../ui/Command'
import { useFloatDismiss, useFloatPosition } from '../../ui/float'
import { useTodoPanelState } from './panel-state'
import { useTodoPreferences } from './preferences'
import s from './TodoSwitcher.module.css'

export const TODO_SWITCHER_LIST_LIMIT = 8
export const TODO_SEARCH_DEBOUNCE_MS = 150

type Row =
  | { kind: 'list'; note: TodoNoteSummary }
  | { kind: 'item'; hit: TodoSearchHits['items'][number] }
  | { kind: 'create'; title: string }

interface Group {
  label: string
  rows: Row[]
}

export function TodoSwitcher({ anchor, notes, activeId, onClose, onOpenList, onCreate }: {
  anchor: () => DOMRect | null
  notes: readonly TodoNoteSummary[]
  activeId: string | null
  onClose: () => void
  onOpenList: (id: string) => void
  onCreate: (title: string) => void
}) {
  const t = useT()
  const recent = useTodoPreferences(st => st.recent)
  const revealItem = useTodoPanelState(st => st.revealItem)
  const ref = useRef<HTMLDivElement | null>(null)
  const input = useRef<HTMLInputElement | null>(null)
  const [query, setQuery] = useState('')
  const term = query.trim()

  const pos = useFloatPosition(ref, { kind: 'rect', get: anchor, place: 'below-start' })
  useFloatDismiss(ref, onClose)
  const width = anchor()?.width ?? 0

  const searchKey = useDebounced(term, TODO_SEARCH_DEBOUNCE_MS)
  const search = useSearchHits(searchKey)

  const groups = useMemo<Group[]>(() => {
    if (!term) {
      const byId = new Map(notes.map(note => [note.id, note]))
      const recents = recent.map(id => byId.get(id)).filter((note): note is TodoNoteSummary => Boolean(note))
      const all = [...notes].sort((a, b) => a.title.localeCompare(b.title))
      return [
        ...(recents.length > 0 ? [{ label: t('todo.recent'), rows: recents.map(note => ({ kind: 'list' as const, note })) }] : []),
        { label: t('todo.allLists'), rows: all.map(note => ({ kind: 'list' as const, note })) },
        { label: '', rows: [{ kind: 'create' as const, title: '' }] },
      ]
    }
    const needle = term.toLocaleLowerCase()
    const lists = notes.filter(note => note.title.toLocaleLowerCase().includes(needle)).slice(0, TODO_SWITCHER_LIST_LIMIT)
    const items = search.hits?.items ?? []
    const exact = notes.some(note => note.title === term)
    return [
      ...(lists.length > 0 ? [{ label: t('todo.searchLists'), rows: lists.map(note => ({ kind: 'list' as const, note })) }] : []),
      ...(items.length > 0 ? [{ label: t('todo.searchItems'), rows: items.map(hit => ({ kind: 'item' as const, hit })) }] : []),
      ...(exact ? [] : [{ label: '', rows: [{ kind: 'create' as const, title: term }] }]),
    ]
  }, [term, notes, recent, search.hits, t])

  const rows = useMemo(() => groups.flatMap(group => group.rows), [groups])
  const { active, select, handleKey, rowRef } = useListSelection({ count: rows.length, loop: true })
  useEffect(() => { select(0) }, [term, select])

  const open = (row: Row) => {
    if (row.kind === 'list') onOpenList(row.note.id)
    else if (row.kind === 'item') {
      revealItem(row.hit.id, row.hit.line)
      onOpenList(row.hit.id)
    } else onCreate(row.title)
  }

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (handleKey(event.key)) {
      event.preventDefault()
      return
    }
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      const row = rows[active]
      if (row) open(row)
    }
  }

  const listsHit = groups.some(group => group.rows.some(row => row.kind !== 'create'))
  const itemsPending = Boolean(term) && (searchKey !== term || search.loading)
  let index = 0

  return createPortal(
    <FocusScope
      scope="popover"
      rootRef={ref}
      activateOnMount
      restingTarget={() => input.current}
      onEscape={() => {
        if (query) setQuery('')
        else onClose()
        return true
      }}
      commands={{ 'view.find': () => input.current?.select() }}
    >
      {({ scopeProps }) => (
        /* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions --
         * ↑↓ 与 ↵ 是整块面的语法,焦点恒在输入框(命令面板的常规做法,判例 WorkspacePalette)。 */
        <Command
          {...scopeProps}
          className={s.panel}
          style={{ left: `${pos.left}px`, top: `${pos.top}px`, ['--todo-switcher-anchor-w' as string]: `${width}px` }}
          role="dialog"
          aria-label={t('todo.search')}
          tabIndex={-1}
          data-focus-ring="none"
          data-testid="todo-switcher"
          onKeyDown={onKeyDown}
        >
          <CommandInput
            ref={input}
            value={query}
            onValueChange={setQuery}
            placeholder={t('todo.search')}
            aria-label={t('todo.search')}
            aria-controls="todo-switcher-list"
            data-testid="todo-switcher-input"
          />

          <CommandList className={s.list} id="todo-switcher-list" aria-label={t('todo.search')}>
            {term && !listsHit && !itemsPending && (
              <CommandEmpty>{t('todo.noHit', { query: term })}</CommandEmpty>
            )}
            {groups.map((group, g) => (
              <CommandGroup key={group.label || `g${g}`} heading={group.label || undefined}>
                {group.rows.map(row => {
                  const i = index++
                  const on = i === active
                  return (
                    <CommandItem
                      key={rowKey(row)}
                      ref={rowRef(i)}
                      active={on}
                      data-testid={`todo-switcher-row-${rowKey(row)}`}
                      onClick={() => { select(i); open(row) }}
                    >
                      <RowBody row={row} term={term} current={row.kind === 'list' && row.note.id === activeId} />
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
            {term && search.error && !search.hits && <p className={s.note}>{t('todo.searchFailed')}</p>}
            {term && search.hits && search.hits.more > 0 && (
              <p className={s.note}>{t('todo.moreHits', { count: search.hits.more })}</p>
            )}
          </CommandList>
        </Command>
      )}
    </FocusScope>,
    document.body,
  )
}

function RowBody({ row, term, current }: { row: Row; term: string; current: boolean }) {
  const t = useT()
  if (row.kind === 'create') {
    return (
      <>
        <Plus className={s.rowIcon} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.rowText}>{row.title ? t('todo.createNamed', { title: row.title }) : t('todo.newList')}</span>
      </>
    )
  }
  if (row.kind === 'list') {
    const open = row.note.total - row.note.done
    return (
      <>
        <span className={s.rowText}><Highlight text={row.note.title} term={term} /></span>
        {current && <span className={s.meta}>{t('todo.current')}</span>}
        <span className={s.meta}>{t('todo.openCount', { count: open })}</span>
      </>
    )
  }
  return (
    <>
      <span className={s.check} aria-hidden="true">{row.hit.done && <Check strokeWidth={2} />}</span>
      <span className={row.hit.done ? `${s.rowText} ${s.done}` : s.rowText}><Highlight text={row.hit.text} term={term} /></span>
      <span className={s.meta}>{row.hit.title}</span>
    </>
  )
}

function Highlight({ text, term }: { text: string; term: string }): ReactNode {
  if (!term) return text
  const at = text.toLocaleLowerCase().indexOf(term.toLocaleLowerCase())
  if (at < 0) return text
  return (
    <>
      {text.slice(0, at)}
      <mark className={s.mark}>{text.slice(at, at + term.length)}</mark>
      {text.slice(at + term.length)}
    </>
  )
}

function rowKey(row: Row): string {
  if (row.kind === 'list') return `list-${row.note.id}`
  if (row.kind === 'item') return `item-${row.hit.id}-${row.hit.line}`
  return 'create'
}

function useDebounced(value: string, ms: number): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    if (!value) {
      setSettled('')
      return
    }
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

function useSearchHits(key: string): { hits: TodoSearchHits | null; loading: boolean; error: boolean } {
  const query = todoSearchFamily.get(key)
  const state = useQueryHeld(query)
  useEffect(() => { if (key) void query.ensure() }, [key, query])
  if (!key) return { hits: null, loading: false, error: false }
  return { hits: state.data ?? null, loading: (state.data === undefined || state.stale) && !state.error, error: Boolean(state.error) }
}
