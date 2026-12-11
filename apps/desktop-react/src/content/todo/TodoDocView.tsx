import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FocusScope } from '../../focus/FocusScope'
import { useT } from '../../i18n'
import type { CaretController } from '../editing/caret-controller'
import { EditableDoc, type HeadingFold } from '../editing/EditableDoc'
import type { EditorDocument } from '../editing/editor-document'
import type { FoldRow } from '../editing/fold-row'
import { useTodoPreferences } from './preferences'
import { todoViewOf, unhideSteps } from './todo-view'

const NO_SECTIONS: readonly string[] = []

export function TodoDocView({ document, density, owner, reveal, onRevealed }: {
  document: EditorDocument
  density: 'drawer' | 'panel'
  owner: string
  reveal?: { readonly line: number; readonly at: number } | null
  onRevealed?: () => void
}): ReactNode {
  const t = useT()
  const mode = useTodoPreferences(s => s.revealMode)
  const showDone = useTodoPreferences(s => s.showDone)
  const doneOpenList = useTodoPreferences(s => s.doneOpen[owner] ?? NO_SECTIONS)
  const foldedList = useTodoPreferences(s => s.folded[owner] ?? NO_SECTIONS)
  const toggleDoneOpen = useTodoPreferences(s => s.toggleDoneOpen)
  const toggleFolded = useTodoPreferences(s => s.toggleFolded)
  const setDoneOpen = useTodoPreferences(s => s.setDoneOpen)
  const setFolded = useTodoPreferences(s => s.setFolded)
  const [editing, setEditing] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const controllerRef = useRef<CaretController | null>(null)
  const checkLabel = useCallback((done: boolean) => t(done ? 'todo.uncheck' : 'todo.check'), [t])

  const lines = useSyncExternalStore(
    useCallback((notify: () => void) => document.subscribe(notify), [document]),
    () => document.lines,
  )
  const view = useMemo(
    () => todoViewOf(lines, { showDone, doneOpen: new Set(doneOpenList), folded: new Set(foldedList) }),
    [lines, showDone, doneOpenList, foldedList],
  )
  const folds = useMemo<FoldRow[]>(() => view.folds.map(fold => (fold.kind === 'done'
    ? {
        key: fold.key,
        at: fold.at,
        open: fold.open,
        label: t('todo.doneCount', { count: fold.count }),
        onToggle: () => toggleDoneOpen(owner, fold.section),
      }
    : {
        key: fold.key,
        at: fold.at,
        open: false,
        label: t('todo.remainingCount', { count: fold.remaining }),
        onToggle: () => toggleFolded(owner, fold.section),
      })), [view, t, owner, toggleDoneOpen, toggleFolded])
  const headingFolds = useMemo(() => new Map<number, HeadingFold>([...view.headings].map(([start, heading]) => [start, {
    folded: heading.folded,
    label: t(heading.folded ? 'todo.unfoldSection' : 'todo.foldSection', { title: heading.section }),
    onToggle: () => toggleFolded(owner, heading.section),
  }])), [view, t, owner, toggleFolded])

  const revealedFor = useRef<number | null>(null)
  useEffect(() => {
    if (!reveal || revealedFor.current === reveal.at) return
    if (view.hidden.has(reveal.line)) {
      const steps = unhideSteps(lines, reveal.line, { showDone, doneOpen: new Set(doneOpenList), folded: new Set(foldedList) })
      for (const section of steps.unfold) setFolded(owner, section, false)
      if (steps.openDone !== null) setDoneOpen(owner, steps.openDone, true)
      if (steps.unfold.length || steps.openDone !== null) return
    }
    const land = () => {
      const row = rootRef.current?.querySelector<HTMLElement>(`[data-unit="${reveal.line}"]`)
      if (!row) return false
      revealedFor.current = reveal.at
      row.scrollIntoView({ block: 'center' })
      document.flash([reveal.line])
      onRevealed?.()
      return true
    }
    if (land()) return
    const frame = requestAnimationFrame(() => {
      if (land()) return
      revealedFor.current = reveal.at
      onRevealed?.()
    })
    return () => cancelAnimationFrame(frame)
  }, [reveal, view, lines, showDone, doneOpenList, foldedList, owner, setFolded, setDoneOpen, document, onRevealed])

  return (
    <FocusScope
      scope="todo"
      owner={owner}
      rootRef={rootRef}
      claiming={editing}
      restingTarget={() => rootRef.current?.querySelector<HTMLElement>('[role="group"]') ?? null}
      onEscape={() => {
        const controller = controllerRef.current
        if (controller?.activeStart === null || !controller) return false
        controller.close()
        return true
      }}
    >
      {({ scopeProps }) => (
        <div {...scopeProps}>
          <EditableDoc
            document={document}
            mode={mode}
            density={density}
            label={t('todo.docLabel')}
            addLabel={t('todo.add')}
            checkLabel={checkLabel}
            onEditingChange={setEditing}
            controllerRef={controllerRef}
            hidden={view.hidden}
            folds={folds}
            headingFolds={headingFolds}
          />
        </div>
      )}
    </FocusScope>
  )
}
