import { useEffect } from 'react'
import type { LineEdit } from '@shared/text/line-edit'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'
import { createMutation, createQuery, createQueryFamily } from './kernel'
import type { Mutation, Query } from './kernel'
import { ResourcePortSlot, type ResourceEventFact, type ResourcePort } from './resource-port'


export const TODO_SCHEME_PREFIX = 'todo:'
export const TODO_NOTES_REF = 'todo:notes'

export function todoSessionRef(sessionId: string): string {
  return `todo:session/${sessionId}`
}

export function todoNoteRef(id: string): string {
  return `todo:note/${id}`
}

export interface TodoDocumentView {
  readonly exists: boolean
  readonly title: string
  readonly filePath: string
  readonly content: string
  readonly revision: string
  readonly updatedAt: number
  readonly total: number
  readonly done: number
}

export interface TodoNoteSummary {
  readonly ref: string
  readonly id: string
  readonly title: string
  readonly updatedAt: number
  readonly total: number
  readonly done: number
}

const slot = new ResourcePortSlot()

export function configureTodoPort(next: ResourcePort | undefined): void {
  slot.configure(next)
}

function failureText(view: ResourceReadView | ResourceOutcomeView): string {
  switch (view.kind) {
    case 'invalid': return view.message
    case 'denied': return view.reason
    case 'failed': return view.error.message
    case 'aborted': return view.reason ?? ''
    default: return ''
  }
}

async function read<T>(ref: string, name: string, query?: Record<string, unknown>): Promise<T> {
  const port = await slot.get()
  await port.ready()
  const answer = await port.read(ref, name, query)
  if (answer.kind === 'ok') return answer.value as T
  throw new Error(failureText(answer))
}

async function run(ref: string, op: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const port = await slot.get()
  await port.ready()
  const outcome = await port.do(ref, op, params)
  if (outcome.kind !== 'ok') throw new Error(failureText(outcome))
  try {
    return JSON.parse(outcome.text) as Record<string, unknown>
  } catch {
    return {}
  }
}


export const todoNotesQuery: Query<{ notes: TodoNoteSummary[] }> = createQuery('todo.notes', () =>
  read<{ notes: TodoNoteSummary[] }>(TODO_NOTES_REF, 'list'),
)

export const todoDocumentFamily = createQueryFamily<TodoDocumentView>('todo.document', ({ key }) =>
  read<TodoDocumentView>(key, 'document'),
)

export interface TodoSearchHits {
  readonly lists: readonly { ref: string; id: string; title: string }[]
  readonly items: readonly { ref: string; id: string; title: string; line: number; text: string; done: boolean }[]
  readonly more: number
}

export const todoSearchFamily = createQueryFamily<TodoSearchHits>('todo.search', ({ key }) =>
  key ? read<TodoSearchHits>(TODO_NOTES_REF, 'search', { q: key }) : Promise.resolve(EMPTY_SEARCH_HITS),
)

const EMPTY_SEARCH_HITS: TodoSearchHits = { lists: [], items: [], more: 0 }


export async function submitTodoEdits(ref: string, edits: readonly LineEdit[], baseRevision: string): Promise<{ conflict: boolean; revision?: string }> {
  const result = await run(ref, 'edit', { edits, baseRevision })
  return { conflict: result.conflict === true, ...(typeof result.revision === 'string' ? { revision: result.revision } : {}) }
}

export const createTodoNote: Mutation<{ title: string }, string | undefined> = createMutation('todo.createNote', {
  run: async ({ title }) => {
    const result = await run(TODO_NOTES_REF, 'create', { title })
    return typeof result.id === 'string' ? result.id : undefined
  },
  settle: () => todoNotesQuery.invalidate(),
})

export const renameTodoNote: Mutation<{ id: string; title: string }, string | undefined> = createMutation('todo.renameNote', {
  key: ({ id }) => id,
  optimistic: ({ id, title }) =>
    todoNotesQuery.patch(prev => prev && { notes: prev.notes.map(note => (note.id === id ? { ...note, title } : note)) }),
  run: async ({ id, title }) => {
    const result = await run(todoNoteRef(id), 'rename', { title })
    return typeof result.id === 'string' ? result.id : undefined
  },
  settle: () => todoNotesQuery.invalidate(),
})

export const deleteTodoNote: Mutation<{ id: string }, void> = createMutation('todo.deleteNote', {
  key: ({ id }) => id,
  optimistic: ({ id }) => todoNotesQuery.patch(prev => prev && { notes: prev.notes.filter(note => note.id !== id) }),
  run: async ({ id }) => { await run(todoNoteRef(id), 'delete', {}) },
  settle: (_result, { id }) => {
    todoNotesQuery.invalidate()
    todoDocumentFamily.drop(todoNoteRef(id))
  },
})

export const createTodoPlan: Mutation<{ sessionId: string; text: string }, void> = createMutation('todo.createPlan', {
  run: async ({ sessionId, text }) => { await run(todoSessionRef(sessionId), 'createPlan', { text }) },
  settle: (_result, { sessionId }) => todoDocumentFamily.invalidate(todoSessionRef(sessionId)),
})


const lastOrigin = new Map<string, 'app' | 'external'>()

export function lastTodoChangeOrigin(ref: string): 'app' | 'external' | undefined {
  return lastOrigin.get(ref)
}

function onTodoFact(fact: ResourceEventFact): void {
  for (const key of todoSearchFamily.keys()) todoSearchFamily.invalidate(key)
  const origin = (fact.payload as { origin?: unknown } | undefined)?.origin
  if (origin === 'app' || origin === 'external') lastOrigin.set(fact.ref, origin)
  if (fact.ref === TODO_NOTES_REF) {
    todoNotesQuery.invalidate()
    for (const key of todoDocumentFamily.keys()) if (key.startsWith('todo:note/')) {
      if (origin === 'app' || origin === 'external') lastOrigin.set(key, origin)
      todoDocumentFamily.invalidate(key)
    }
    return
  }
  if (fact.event === 'created' || fact.event === 'deleted') todoNotesQuery.invalidate()
  todoDocumentFamily.invalidate(fact.ref)
}

let openCount = 0
let unsubscribe: (() => void) | undefined

export async function openTodoSource(): Promise<void> {
  openCount += 1
  if (openCount > 1) return
  const port = await slot.get()
  await port.ready()
  if (openCount === 0) return
  unsubscribe?.()
  unsubscribe = port.onResourceEvent(TODO_SCHEME_PREFIX, onTodoFact)
}

export function closeTodoSource(): void {
  if (openCount > 0) openCount -= 1
  if (openCount > 0) return
  unsubscribe?.()
  unsubscribe = undefined
}

export function useTodoLive(): void {
  useEffect(() => {
    void openTodoSource()
    return () => closeTodoSource()
  }, [])
}

export function resetTodoSource(): void {
  openCount = 0
  unsubscribe?.()
  unsubscribe = undefined
  lastOrigin.clear()
  todoNotesQuery.reset()
  todoDocumentFamily.reset()
  todoSearchFamily.reset()
  createTodoNote.reset()
  renameTodoNote.reset()
  deleteTodoNote.reset()
  createTodoPlan.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetTodoSource)
}
