import { create } from 'zustand'
import { activateScopeAfterCommit } from '../../focus/after-commit'


interface SessionContextDrawerStore {
  readonly open: ReadonlySet<string>
}

export const useSessionContextDrawerStore = create<SessionContextDrawerStore>()(() => ({ open: new Set<string>() }))

function setOpen(sessionId: string, open: boolean): void {
  const current = useSessionContextDrawerStore.getState().open
  if (current.has(sessionId) === open) return
  const next = new Set(current)
  if (open) next.add(sessionId)
  else next.delete(sessionId)
  useSessionContextDrawerStore.setState({ open: next })
}

export function useSessionContextOpen(sessionId: string): boolean {
  return useSessionContextDrawerStore((state) => state.open.has(sessionId))
}

export function openSessionContext(sessionId: string): void {
  setOpen(sessionId, true)
  activateScopeAfterCommit('sessionContext', { owner: sessionId })
}

export function closeSessionContext(sessionId: string): void {
  setOpen(sessionId, false)
}

export function escapeSessionContext(sessionId: string): boolean {
  if (!useSessionContextDrawerStore.getState().open.has(sessionId)) return false
  closeSessionContext(sessionId)
  return true
}

if (import.meta.hot) import.meta.hot.dispose(() => useSessionContextDrawerStore.setState({ open: new Set<string>() }))
