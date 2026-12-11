import { useEffect, useRef } from 'react'
import { useMutation, useQuery } from '../../data/kernel'
import {
  createTodoNote,
  todoDocumentFamily,
  todoNoteRef,
  todoNotesQuery,
  useTodoLive,
  type TodoNoteSummary,
} from '../../data/todo-source'
import { FocusScope } from '../../focus/FocusScope'
import { CircleAlert } from '../../components/icons'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { useScrollMemory } from '../../ui/scroll-memory'
import { PANEL_KIND } from '../../stage/panel-ref'
import { usePanelVisibility } from '../visibility'
import { useTodoPanelState } from './panel-state'
import { todoNoteViewKey, useTodoPreferences } from './preferences'
import { TodoDocView } from './TodoDocView'
import { TodoHeader } from './TodoHeader'
import { todoScrollPorts, useTodoEditorDocument } from './todo-document'
import s from './TodoPanel.module.css'
import { Alert, AlertAction, AlertTitle } from '../../ui/Alert'

const TODO_PANEL_REF = { kind: PANEL_KIND, key: 'todo' } as const

export function TodoPanel() {
  const t = useT()
  useTodoLive()
  const notes = useQuery(todoNotesQuery)
  useEffect(() => { void todoNotesQuery.ensure() }, [])
  const creating = useMutation(createTodoNote)
  const activeNoteId = useTodoPreferences(st => st.activeNoteId)
  const setActiveNoteId = useTodoPreferences(st => st.setActiveNoteId)
  const openSwitcher = useTodoPanelState(st => st.openSwitcher)
  const { headerInStrip } = usePanelVisibility()
  const rootRef = useRef<HTMLDivElement | null>(null)

  const list = notes.data?.notes ?? []
  const active = list.find(note => note.id === activeNoteId) ?? list[0]

  const createNote = async () => {
    const id = await createTodoNote.run({ title: t('todo.newListTitle') })
    if (id) setActiveNoteId(id)
  }

  return (
    <div className={s.panel} data-testid="todo-panel">
      {!headerInStrip && <TodoHeader contentRef={TODO_PANEL_REF} placement="inline" />}
      <FocusScope
        scope="todoLists"
        owner="body"
        rootRef={rootRef}
        commands={{ 'view.find': openSwitcher }}
      >
        {({ scopeProps }) => (
          <div {...scopeProps} className={s.main} tabIndex={-1} data-focus-ring="none">
            {notes.error && (
              <div className={s.notice}>
                <Alert variant="destructive">
                  <CircleAlert aria-hidden="true" />
                  <AlertTitle>{t('todo.readFailed')}</AlertTitle>
                  <AlertAction>
                    <Button size="xs" onClick={() => void todoNotesQuery.refetch()}>{t('todo.retry')}</Button>
                  </AlertAction>
                </Alert>
              </div>
            )}

            {notes.data && list.length === 0 && (
              <div className={s.empty}>
                <p>{t('todo.empty')}</p>
                <Button variant="secondary" size="sm" disabled={creating.pending} onClick={() => void createNote()}>{t('todo.newList')}</Button>
              </div>
            )}

            {active && <NoteBody key={active.id} note={active} />}
          </div>
        )}
      </FocusScope>
    </div>
  )
}

function NoteBody({ note }: { note: TodoNoteSummary }) {
  const t = useT()
  const ref = todoNoteRef(note.id)
  const { document, error } = useTodoEditorDocument(ref)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const { onScroll } = useScrollMemory(scrollRef, ref, todoScrollPorts)
  const reveal = useTodoPanelState(st => (st.reveal && st.reveal.id === note.id ? st.reveal : null))
  const consumeReveal = useTodoPanelState(st => st.consumeReveal)

  return (
    <div ref={scrollRef} className={s.body} onScroll={onScroll} data-todo-body="">
      {error && !document && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{t('todo.readFailed')}</AlertTitle>
          <AlertAction>
            <Button size="xs" onClick={() => void todoDocumentFamily.get(ref).refetch()}>{t('todo.retry')}</Button>
          </AlertAction>
        </Alert>
      )}
      {document && (
        <TodoDocView document={document} density="panel" owner={todoNoteViewKey(note.id)} reveal={reveal} onRevealed={consumeReveal} />
      )}
    </div>
  )
}
