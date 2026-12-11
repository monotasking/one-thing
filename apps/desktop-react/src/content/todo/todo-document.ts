import { useEffect, useState } from 'react'
import { useQuery } from '../../data/kernel'
import { lastTodoChangeOrigin, submitTodoEdits, todoDocumentFamily, type TodoDocumentView } from '../../data/todo-source'
import { EditorDocument } from '../editing/editor-document'


interface Entry {
  document: EditorDocument
  users: number
}

const registry = new Map<string, Entry>()

const scrolls = new Map<string, number>()

export const todoScrollPorts = {
  read: (ref: string): number | undefined => scrolls.get(ref),
  write: (ref: string, top: number): void => { scrolls.set(ref, top) },
}

function acquire(ref: string, view: TodoDocumentView): EditorDocument {
  const existing = registry.get(ref)
  if (existing) {
    existing.users += 1
    return existing.document
  }
  const query = todoDocumentFamily.get(ref)
  const document = new EditorDocument(view.content, view.revision, {
    submit: (edits, baseRevision) => submitTodoEdits(ref, edits, baseRevision),
    requestReload: () => { void query.refetch() },
  })
  registry.set(ref, { document, users: 1 })
  return document
}

function release(ref: string): void {
  const entry = registry.get(ref)
  if (!entry) return
  entry.users -= 1
  if (entry.users > 0) return
  registry.delete(ref)
  void entry.document.dispose()
}

export interface TodoEditorDocumentState {
  readonly view: TodoDocumentView | undefined
  readonly document: EditorDocument | null
  readonly error: string | undefined
  readonly loading: boolean
}

export function useTodoEditorDocument(ref: string): TodoEditorDocumentState {
  const query = todoDocumentFamily.get(ref)
  const snapshot = useQuery(query)
  const view = snapshot.data
  const [document, setDocument] = useState<EditorDocument | null>(null)
  const ready = view !== undefined && view.exists

  useEffect(() => { void query.ensure() }, [query])

  useEffect(() => {
    if (!ready || !view) return undefined
    const doc = acquire(ref, view)
    setDocument(doc)
    return () => {
      setDocument(null)
      release(ref)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, ready])

  useEffect(() => {
    if (!document || !view || !view.exists) return
    document.receive(view.content, view.revision, lastTodoChangeOrigin(ref) === 'external')
  }, [document, view, ref])

  return { view, document, error: snapshot.error, loading: snapshot.phase === 'initial' || (snapshot.data === undefined && snapshot.inflight) }
}

export function resetTodoDocuments(): void {
  for (const entry of registry.values()) void entry.document.dispose()
  registry.clear()
  scrolls.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetTodoDocuments)
}
