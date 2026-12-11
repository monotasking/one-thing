import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Ellipsis, ListChecks, Search } from '../../components/icons'
import { useQuery } from '../../data/kernel'
import { createTodoNote, renameTodoNote, todoNotesQuery, useTodoLive, type TodoNoteSummary } from '../../data/todo-source'
import { activateScopeAfterCommit } from '../../focus/after-commit'
import { FocusScope } from '../../focus/FocusScope'
import { useT } from '../../i18n'
import { currentKeymapPlatform, useKeymapState } from '../../keymap/store'
import { effectiveCombos, formatCombo } from '../../keymap/transitions'
import { ButtonBase } from '../../ui/ButtonBase'
import { IconButton } from '../../ui/IconButton'
import { Kbd } from '../../ui/Kbd'
import { Tooltip } from '../../ui/Tooltip'
import type { StripHeaderProps } from '../../workbench/kinds'
import { useTodoPanelState } from './panel-state'
import { useTodoPreferences } from './preferences'
import { RenameField, TodoMenu } from './TodoMenus'
import { TodoSwitcher } from './TodoSwitcher'
import s from './TodoHeader.module.css'

export function TodoHeader({ placement }: StripHeaderProps & { placement: 'strip' | 'inline' }) {
  const t = useT()
  useTodoLive()
  const notes = useQuery(todoNotesQuery)
  useEffect(() => { void todoNotesQuery.ensure() }, [])
  const activeNoteId = useTodoPreferences(st => st.activeNoteId)
  const setActiveNoteId = useTodoPreferences(st => st.setActiveNoteId)
  const replaceNoteId = useTodoPreferences(st => st.replaceNoteId)
  const switcherOpen = useTodoPanelState(st => st.switcherOpen)
  const openSwitcher = useTodoPanelState(st => st.openSwitcher)
  const closeSwitcher = useTodoPanelState(st => st.closeSwitcher)
  const keymap = useKeymapState()
  const findCombo = effectiveCombos(keymap, 'view.find')[0] ?? null

  const list = notes.data?.notes ?? []
  const active = list.find(note => note.id === activeNoteId) ?? list[0]

  const rootRef = useRef<HTMLDivElement | null>(null)
  const headRef = useRef<HTMLDivElement | null>(null)
  const moreRef = useRef<HTMLButtonElement | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; noteId: string | null } | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)

  const createNote = async (title?: string) => {
    const id = await createTodoNote.run({ title: title || t('todo.newListTitle') })
    if (id) setActiveNoteId(id)
  }

  const commitRename = () => {
    if (!renaming) return
    const title = renaming.title.trim()
    const from = renaming.id
    setRenaming(null)
    if (!title) return
    void renameTodoNote.run({ id: from, title }).then(to => { if (to) replaceNoteId(from, to) })
  }

  const title = active?.title ?? t('todo.lists')

  return (
    <FocusScope
      scope="todoLists"
      owner="header"
      rootRef={rootRef}
      restingTarget={() =>
        rootRef.current?.querySelector<HTMLElement>('[data-todo-rename]')
        ?? rootRef.current?.querySelector<HTMLElement>('[data-todo-name]')
        ?? null}
      commands={{ 'view.find': openSwitcher }}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.wrap} data-placement={placement} data-testid="todo-header">
          <div ref={headRef} className={s.head}>
            
            <ListChecks className={s.appIcon} data-strip-grab="" strokeWidth={1.75} aria-hidden="true" />
            {renaming ? (
              <RenameField
                value={renaming.title}
                label={t('todo.rename')}
                onChange={value => setRenaming({ ...renaming, title: value })}
                onCommit={commitRename}
                onCancel={() => setRenaming(null)}
              />
            ) : (
              <>
                <Tooltip content={title}>
                  <ButtonBase
                    className={s.name}
                    data-strip-grab=""
                    data-todo-name=""
                    data-testid="todo-switcher-trigger"
                    aria-haspopup="dialog"
                    aria-expanded={switcherOpen}
                    aria-label={t('todo.switchList', { title })}
                    onClick={openSwitcher}
                    onContextMenu={event => {
                      if (!active) return
                      event.preventDefault()
                      setMenu({ x: event.clientX, y: event.clientY, noteId: active.id })
                    }}
                  >
                    <span className={s.nameText}>{title}</span>
                    <ChevronDown className={s.caret} strokeWidth={1.75} aria-hidden="true" />
                  </ButtonBase>
                </Tooltip>
                <div className={s.spacer} />
              </>
            )}
            <ButtonBase className={s.search} data-testid="todo-search-trigger" onClick={openSwitcher}>
              <Search className={s.searchIcon} strokeWidth={1.75} aria-hidden="true" />
              <span className={s.searchText}>{t('todo.search')}</span>
              {findCombo && formatCombo(findCombo, currentKeymapPlatform()).map(cap => <Kbd key={cap}>{cap}</Kbd>)}
            </ButtonBase>
            <IconButton className={s.searchNarrow} icon={Search} label={t('todo.search')} size="sm" onClick={openSwitcher} />
            <IconButton
              ref={moreRef}
              icon={Ellipsis}
              label={t('todo.more')}
              size="sm"
              onClick={() => {
                const rect = moreRef.current?.getBoundingClientRect()
                if (rect) setMenu({ x: rect.left, y: rect.bottom, noteId: null })
              }}
            />
          </div>

          {menu && (
            <TodoMenu
              at={menu}
              note={menu.noteId === null ? active : list.find(note => note.id === menu.noteId)}
              contextual={menu.noteId !== null}
              anchor={menu.noteId === null ? () => moreRef.current?.getBoundingClientRect() ?? null : undefined}
              onClose={() => setMenu(null)}
              onCreate={() => void createNote()}
              onRename={(note: TodoNoteSummary) => {
                setRenaming({ id: note.id, title: note.title })
                activateScopeAfterCommit('todoLists', { owner: 'header' })
              }}
            />
          )}

          {switcherOpen && (
            <TodoSwitcher
              anchor={() => headRef.current?.getBoundingClientRect() ?? null}
              notes={list}
              activeId={active?.id ?? null}
              onClose={closeSwitcher}
              onOpenList={id => { setActiveNoteId(id); closeSwitcher() }}
              onCreate={name => { closeSwitcher(); void createNote(name) }}
            />
          )}
        </div>
      )}
    </FocusScope>
  )
}

export function TodoStripHeader(props: StripHeaderProps) {
  return <TodoHeader {...props} placement="strip" />
}
