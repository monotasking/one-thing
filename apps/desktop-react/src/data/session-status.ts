import { useMemo } from 'react'
import { create } from 'zustand'
import { sessionContract, type SessionStatus } from '@onething/contract/session'
import { nextApi } from './next/next-connection'
import { nextStream } from './next/next-stream'


export type SessionPresence =
  | { readonly kind: 'running' }
  | { readonly kind: 'permission'; readonly count: number }
  | { readonly kind: 'failed' }
  | { readonly kind: 'aborted' }

export function presenceOf(status: SessionStatus | null | undefined): SessionPresence | null {
  if (!status) return null
  if (status.pendingPermissions > 0) return { kind: 'permission', count: status.pendingPermissions }
  if (status.running) return { kind: 'running' }
  if (status.lastRunOutcome === 'failed') return { kind: 'failed' }
  if (status.lastRunOutcome === 'aborted') return { kind: 'aborted' }
  return null
}

const WATCHED: ReadonlySet<string> = new Set([
  'run/start',
  'run/end',
  'run/rejected',
  'permission/asked',
  'permission/answered',
  'permission/waived',
])

const COALESCE_MS = 300

interface SessionStatusState {
  readonly byId: Readonly<Record<string, SessionStatus>>
  merge: (next: Readonly<Record<string, SessionStatus>>) => void
  reset: () => void
}

export const useSessionStatus = create<SessionStatusState>((set) => ({
  byId: {},
  merge: (next) =>
    set((state) => {
      const byId = { ...state.byId }
      let changed = false
      for (const [id, status] of Object.entries(next)) {
        const prev = byId[id]
        if (
          prev &&
          prev.running === status.running &&
          prev.pendingPermissions === status.pendingPermissions &&
          prev.lastRunOutcome === status.lastRunOutcome
        ) {
          continue
        }
        byId[id] = status
        changed = true
      }
      return changed ? { byId } : state
    }),
  reset: () => set({ byId: {} }),
}))

export function usePresenceOf(sessionId: string): SessionPresence | null {
  const status = useSessionStatus((state) => state.byId[sessionId])
  return useMemo(() => presenceOf(status), [status])
}

export async function refreshSessionStatuses(sessionIds: readonly string[]): Promise<void> {
  const ids = [...new Set(sessionIds)].slice(0, 200)
  if (ids.length === 0) return
  try {
    const api = await nextApi(sessionContract)
    useSessionStatus.getState().merge(await api.queries.statuses({ sessionIds: ids }))
  } catch {
  }
}

let stop: (() => void) | null = null

export function startSessionStatus(): () => void {
  if (stop) return stop
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null

  const flush = (): void => {
    timer = null
    const ids = [...pending]
    pending.clear()
    void refreshSessionStatuses(ids)
  }

  const unsubscribe = nextStream().onRecord((sessionId, record) => {
    if (!WATCHED.has(record.type)) return
    pending.add(sessionId)
    if (timer === null) timer = setTimeout(flush, COALESCE_MS)
  })

  const stopReady = nextStream().onReady(() => {
    void refreshSessionStatuses(Object.keys(useSessionStatus.getState().byId))
  })

  stop = () => {
    unsubscribe()
    stopReady()
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending.clear()
    stop = null
  }
  return stop
}
