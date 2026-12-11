import { useCallback, useRef, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import {
  buildProjects,
  toPreviewMessage,
  toSessionChapter,
  toSessionMarker,
  sessionBelongsToSpace,
} from '../expose/projection'
import { currentSpaceId, subscribeCurrentSpace } from '../workspace/current'
import type {
  ProjectSummary,
  SessionChapter,
  SessionMarker,
  SessionPreviewMessage,
  SessionSummary,
} from '../expose/types'
import { createMutation, createQuery, createQueryFamily, messageOf, useQuery } from './kernel'
import type { Mutation, QuerySnapshot } from './kernel'
import { sessionsPort } from './sessions-port'
import { chooseBackend } from './backends'
import type { SessionsBackend, SessionsPushTarget } from './sessions-backend'
import { legacySessionsBackend } from './sessions-backend-legacy'
import { NextSessionsBackend } from './next/session-list-next'


export const REFRESH_THROTTLE_MS = 1000

const NO_JUST_CREATED: ReadonlySet<string> = new Set()

export const PREVIEW_PAGE_SIZE = 20


async function orEmpty<T>(load: () => Promise<T[]>): Promise<T[]> {
  try {
    return await load()
  } catch {
    return []
  }
}

export const chaptersQuery = createQueryFamily<SessionChapter[]>('sessions.chapters', (ctx) =>
  orEmpty(async () => {
    const port = await sessionsPort()
    const response = await port.getSegments(ctx.key)
    return response.success ? (response.segments ?? []).map(toSessionChapter) : []
  }),
)

export const messagesQuery = createQueryFamily<SessionPreviewMessage[]>('sessions.messages', (ctx) =>
  orEmpty(async () => {
    const port = await sessionsPort()
    const response = await port.getMessagesPage(ctx.key, PREVIEW_PAGE_SIZE)
    return response.success ? (response.messages ?? []).map(toPreviewMessage) : []
  }),
)

export const markersQuery = createQueryFamily<SessionMarker[]>('sessions.markers', (ctx) =>
  orEmpty(async () => {
    const port = await sessionsPort()
    const response = await port.getUserMarkers(ctx.key)
    return response.success ? (response.markers ?? []).map(toSessionMarker) : []
  }),
)


function sameSession(a: SessionSummary, b: SessionSummary): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.kind === b.kind &&
    a.projectId === b.projectId &&
    a.updatedAt === b.updatedAt &&
    a.preview === b.preview &&
    a.digest === b.digest &&
    a.messageCount === b.messageCount &&
    a.model === b.model &&
    a.provider === b.provider &&
    a.agentId === b.agentId &&
    a.workspaceId === b.workspaceId &&
    a.isPinned === b.isPinned &&
    a.roomId === b.roomId
  )
}

const legacySessions = (): SessionsBackend => legacySessionsBackend
const nextSessions = (): SessionsBackend => new NextSessionsBackend()
function sessionsBackend(): SessionsBackend {
  return chooseBackend({ legacy: legacySessions, next: nextSessions })
}

export function canAddWorkdirLater(): boolean {
  return sessionsBackend().workdirCanBeAddedLater
}

export const sessionsQuery = createQuery<readonly SessionSummary[]>(
  'sessions.list',
  () => sessionsBackend().fetchSessions(),
  { equals: (a, b) => a.length === b.length && a.every((s, i) => sameSession(s, b[i])) },
)

export type CreateSessionOutcome =
  | {
      ok: true
      sessionId: string
      workdirError?: string
    }
  | { ok: false; error: string; code?: string }

export interface SessionsSourceState {
  sessions: SessionSummary[]
  projects: ProjectSummary[]
  justCreatedIds: ReadonlySet<string>


  start: () => Promise<void>
  refresh: () => Promise<void>
  create: (projectId: string | null, sessionKind?: 'project') => Promise<CreateSessionOutcome>
  setWorkingDirectory: (
    sessionId: string,
    workingDirectory: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>
  setPinned: (
    sessionId: string,
    isPinned: boolean,
  ) => Promise<{ ok: true } | { ok: false; error: string }>
  rename: (
    sessionId: string,
    newName: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>
  remove: (sessionId: string) => Promise<{ ok: true } | { ok: false; error: string }>
  ensureChapters: (sessionId: string) => Promise<void>
  ensureMessages: (sessionId: string) => Promise<void>
  ensureMarkers: (sessionId: string) => Promise<void>
  reset: () => void
}

function project(sessions: SessionSummary[]): Pick<SessionsSourceState, 'sessions' | 'projects'> {
  return { sessions, projects: buildProjects(sessions) }
}

const NO_SESSIONS: readonly SessionSummary[] = []

function ledger(): readonly SessionSummary[] {
  return sessionsQuery.get().data ?? NO_SESSIONS
}

function visibleOf(all: readonly SessionSummary[]): SessionSummary[] {
  const spaceId = currentSpaceId()
  return all.filter((s) => sessionBelongsToSpace(s, spaceId))
}

function patchLedger(next: (all: readonly SessionSummary[]) => readonly SessionSummary[]): void {
  const current = sessionsQuery.get().data
  if (!current) return
  const updated = next(current)
  if (updated === current) return
  sessionsQuery.patch(updated)
}

let unsubscribe: (() => void) | undefined
let unsubscribeSpace: (() => void) | undefined
let started = false
let lastRefreshAt = 0
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let reconcile: Promise<void> | undefined

export type SessionsRemovedListener = (removedIds: readonly string[]) => void

const removedListeners = new Set<SessionsRemovedListener>()

export function onSessionsRemoved(listener: SessionsRemovedListener): () => void {
  removedListeners.add(listener)
  return () => removedListeners.delete(listener)
}

const deletedListeners = new Set<SessionsRemovedListener>()

export function onSessionsDeleted(listener: SessionsRemovedListener): () => void {
  deletedListeners.add(listener)
  return () => deletedListeners.delete(listener)
}

function dropSessionCaches(sessionId: string): void {
  chaptersQuery.drop(sessionId)
  messagesQuery.drop(sessionId)
  markersQuery.drop(sessionId)
}


export const CREATE_KEY = 'create'

export function workdirKey(sessionId: string): string {
  return `workdir:${sessionId}`
}

export function pinKey(sessionId: string): string {
  return `pin:${sessionId}`
}

export function renameKey(sessionId: string): string {
  return `rename:${sessionId}`
}

export function deleteKey(sessionId: string): string {
  return `delete:${sessionId}`
}

export type SessionWrite =
  | { kind: 'create'; projectId: string | null; sessionKind?: 'project' }
  | { kind: 'workdir'; sessionId: string; workingDirectory: string }
  | { kind: 'pin'; sessionId: string; isPinned: boolean }
  | { kind: 'rename'; sessionId: string; newName: string }
  | { kind: 'delete'; sessionId: string }

export type WorkdirOutcome = { ok: true } | { ok: false; error: string }

export type PinOutcome = { ok: true } | { ok: false; error: string }

export type RenameOutcome = { ok: true } | { ok: false; error: string }

export type DeleteOutcome = { ok: true } | { ok: false; error: string }

export type SessionWriteResult =
  | { kind: 'create'; outcome: CreateSessionOutcome }
  | { kind: 'workdir'; outcome: WorkdirOutcome }
  | { kind: 'pin'; outcome: PinOutcome }
  | { kind: 'rename'; outcome: RenameOutcome }
  | { kind: 'delete'; outcome: DeleteOutcome }

export const sessionMutation: Mutation<SessionWrite, SessionWriteResult> = createMutation<
  SessionWrite,
  SessionWriteResult
>('sessions.write', {
  key: (input) => {
    if (input.kind === 'create') return CREATE_KEY
    if (input.kind === 'pin') return pinKey(input.sessionId)
    if (input.kind === 'rename') return renameKey(input.sessionId)
    if (input.kind === 'delete') return deleteKey(input.sessionId)
    return workdirKey(input.sessionId)
  },

  run: async (input) => {
    if (input.kind === 'create') {
      return {
        kind: 'create',
        outcome: await sessionsBackend().create({
          spaceId: currentSpaceId(),
          projectId: input.projectId,
          ...(input.sessionKind ? { sessionKind: input.sessionKind } : {}),
        }),
      }
    }
    if (input.kind === 'workdir') {
      return { kind: 'workdir', outcome: await sessionsBackend().setWorkdir(input.sessionId, input.workingDirectory) }
    }
    const port = await sessionsPort()
    if (input.kind === 'pin') {
      return { kind: 'pin', outcome: await updatePin(port, input.sessionId, input.isPinned) }
    }
    if (input.kind === 'rename') {
      return { kind: 'rename', outcome: await renameSession(port, input.sessionId, input.newName) }
    }
    return { kind: 'delete', outcome: await deleteSession(port, input.sessionId) }
  },

  settle: (result) => {
    if (!result.outcome.ok) return
    reconcile = sessionsQuery.refetch()
  },
})

async function updatePin(
  port: Awaited<ReturnType<typeof sessionsPort>>,
  sessionId: string,
  isPinned: boolean,
): Promise<PinOutcome> {
  try {
    const updated = await port.updatePin(sessionId, isPinned)
    if (!updated?.success) {
      return { ok: false, error: updated?.error || 'sessions.updatePin 未成功' }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

async function renameSession(
  port: Awaited<ReturnType<typeof sessionsPort>>,
  sessionId: string,
  newName: string,
): Promise<RenameOutcome> {
  try {
    const updated = await port.rename(sessionId, newName)
    if (!updated?.success) {
      return { ok: false, error: updated?.error || 'sessions.rename 未成功' }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

async function deleteSession(
  port: Awaited<ReturnType<typeof sessionsPort>>,
  sessionId: string,
): Promise<DeleteOutcome> {
  try {
    const deleted = await port.delete(sessionId)
    if (!deleted?.success) {
      return { ok: false, error: deleted?.error || 'sessions.delete 未成功' }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

function republish(): void {
  const visible = visibleOf(ledger())
  const held = useSessionsSource.getState().sessions
  if (held.length === visible.length && held.every((s, i) => s === visible[i])) return
  useSessionsSource.setState(project(visible))
}

export const useSessionsSource = create<SessionsSourceState>()((set, get) => {
  function scheduleRefresh(): void {
    if (refreshTimer) return
    const wait = Math.max(0, lastRefreshAt + REFRESH_THROTTLE_MS - Date.now())
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      lastRefreshAt = Date.now()
      void sessionsQuery.refetch()
    }, wait)
  }

  function removeSessions(gone: ReadonlySet<string>): void {
    for (const id of gone) dropSessionCaches(id)
    if ([...gone].some((id) => get().justCreatedIds.has(id))) {
      set({ justCreatedIds: new Set([...get().justCreatedIds].filter((id) => !gone.has(id))) })
    }
    patchLedger((all) => {
      const next = all.filter((s) => !gone.has(s.id))
      return next.length === all.length ? all : next
    })

    for (const listener of removedListeners) listener([...gone])
    for (const listener of deletedListeners) listener([...gone])
  }

  function onSpaceChanged(): void {
    const before = new Set(get().sessions.map((s) => s.id))
    republish()
    const left = [...before].filter((id) => !get().sessions.some((s) => s.id === id))
    if (left.length === 0) return
    for (const listener of removedListeners) listener(left)
  }

  const pushTarget: SessionsPushTarget = {
    ledger,
    scheduleRefresh,
    patchLedger,
    invalidateMessages: (sessionId) => messagesQuery.invalidate(sessionId),
    invalidateMarkers: (sessionId) => markersQuery.invalidate(sessionId),
    invalidateChapters: (sessionId) => chaptersQuery.invalidate(sessionId),
    removeSessions,
  }

  return {
    sessions: [],
    projects: [],
    justCreatedIds: NO_JUST_CREATED,

    start: async () => {
      if (started) return
      started = true
      unsubscribe = await sessionsBackend().listen(pushTarget)
      unsubscribeSpace = subscribeCurrentSpace(onSpaceChanged)
      lastRefreshAt = Date.now()
      await sessionsQuery.ensure()
    },

    refresh: async () => {
      lastRefreshAt = Date.now()
      await sessionsQuery.refetch()
    },

    create: async (projectId, sessionKind) => {
      const result = await sessionMutation.run({ kind: 'create', projectId, ...(sessionKind ? { sessionKind } : {}) })
      await reconcile
      if (result?.kind !== 'create') return { ok: false, error: 'sessions.create 未成功' }
      if (result.outcome.ok) {
        const createdId = result.outcome.sessionId
        set((state) => ({ justCreatedIds: new Set(state.justCreatedIds).add(createdId) }))
      }
      return result.outcome
    },

    setWorkingDirectory: async (sessionId, workingDirectory) => {
      if (!sessionId) return { ok: false, error: 'sessionId 为空' }
      const result = await sessionMutation.run({ kind: 'workdir', sessionId, workingDirectory })
      await reconcile
      if (result?.kind !== 'workdir') return { ok: false, error: 'sessions.updateWorkingDirectory 未成功' }
      return result.outcome
    },

    setPinned: async (sessionId, isPinned) => {
      if (!sessionId) return { ok: false, error: 'sessionId 为空' }
      const flip = (want: boolean) =>
        patchLedger((all) =>
          all.some((s) => s.id === sessionId && s.isPinned !== want)
            ? all.map((s) => (s.id === sessionId ? { ...s, isPinned: want } : s))
            : all,
        )
      flip(isPinned)
      const result = await sessionMutation.run({ kind: 'pin', sessionId, isPinned })
      await reconcile
      const outcome: PinOutcome =
        result?.kind === 'pin' ? result.outcome : { ok: false, error: 'sessions.updatePin 未成功' }
      if (!outcome.ok) flip(!isPinned)
      return outcome
    },

    rename: async (sessionId, newName) => {
      if (!sessionId) return { ok: false, error: 'sessionId 为空' }
      const next = newName.trim()
      const before = sessionsQuery.get().data?.find((s) => s.id === sessionId)?.title
      if (!next || (before !== undefined && next === before)) return { ok: true }
      const put = (title: string) =>
        patchLedger((all) =>
          all.some((s) => s.id === sessionId && s.title !== title)
            ? all.map((s) => (s.id === sessionId ? { ...s, title } : s))
            : all,
        )
      put(next)
      const result = await sessionMutation.run({ kind: 'rename', sessionId, newName: next })
      await reconcile
      const outcome: RenameOutcome =
        result?.kind === 'rename' ? result.outcome : { ok: false, error: 'sessions.rename 未成功' }
      if (!outcome.ok && before !== undefined) put(before)
      return outcome
    },

    remove: async (sessionId) => {
      if (!sessionId) return { ok: false, error: 'sessionId 为空' }
      const result = await sessionMutation.run({ kind: 'delete', sessionId })
      await reconcile
      return result?.kind === 'delete'
        ? result.outcome
        : { ok: false, error: 'sessions.delete 未成功' }
    },

    ensureChapters: async (sessionId) => {
      if (!sessionId) return
      await chaptersQuery.get(sessionId).ensure()
    },

    ensureMessages: async (sessionId) => {
      if (!sessionId) return
      await messagesQuery.get(sessionId).ensure()
    },

    ensureMarkers: async (sessionId) => {
      if (!sessionId) return
      await markersQuery.get(sessionId).ensure()
    },

    reset: () => {
      unsubscribe?.()
      unsubscribe = undefined
      unsubscribeSpace?.()
      unsubscribeSpace = undefined
      started = false
      lastRefreshAt = 0
      reconcile = undefined
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = undefined
      sessionsQuery.reset()
      sessionMutation.reset()
      chaptersQuery.reset()
      messagesQuery.reset()
      markersQuery.reset()
      set({
        sessions: [],
        projects: [],
        justCreatedIds: NO_JUST_CREATED,
      })
    },
  }
})

sessionsQuery.subscribe(republish)

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    useSessionsSource.getState().reset()
  })
}

export function currentSessions(): SessionSummary[] {
  return useSessionsSource.getState().sessions
}


export function useSessionsList(): QuerySnapshot<readonly SessionSummary[]> {
  return useQuery(sessionsQuery)
}


export function useSessionChapters(sessionId: string): QuerySnapshot<SessionChapter[]> {
  return useQuery(chaptersQuery.get(sessionId))
}

export function useSessionMessages(sessionId: string): QuerySnapshot<SessionPreviewMessage[]> {
  return useQuery(messagesQuery.get(sessionId))
}

export function useSessionMarkers(sessionId: string): QuerySnapshot<SessionMarker[]> {
  return useQuery(markersQuery.get(sessionId))
}

const EMPTY_CHAPTER_RECORD: Readonly<Record<string, SessionChapter[]>> = {}

export function useChapterRecord(): Readonly<Record<string, SessionChapter[]>> {
  const cache = useRef<{ revs: string | null; value: Readonly<Record<string, SessionChapter[]>> }>({
    revs: null,
    value: EMPTY_CHAPTER_RECORD,
  })

  const subscribe = useCallback((listener: () => void) => chaptersQuery.subscribe(listener), [])

  const snapshot = useCallback(() => {
    const ids = chaptersQuery.keys()
    const revs = ids.map((id) => `${id}:${chaptersQuery.get(id).get().dataRev}`).join('\n')
    const held = cache.current
    if (held.revs === revs) return held.value
    const value: Record<string, SessionChapter[]> = {}
    for (const id of ids) {
      const chapters = chaptersQuery.get(id).get().data
      if (chapters) value[id] = chapters
    }
    cache.current = { revs, value }
    return value
  }, [])

  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
