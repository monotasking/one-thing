import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { useWorkbenchStore } from '../workbench/store'
import { CENTER_REGION } from '../workbench/regions'
import { sessionRefOf } from './session-ref'
import { sessionGroupsOf, sessionSplitGroupOf, type SessionPairEntry } from './session-pairs'

export interface StoredSessionGroup {
  readonly ids: readonly [string, string]
}

interface SessionGroupsStore {
  groups: StoredSessionGroup[]
  observe: (ids: readonly [string, string]) => void
  forget: (sessionId: string) => void
  remove: (ids: readonly [string, string]) => void
}

export const useSessionGroupsStore = create<SessionGroupsStore>()(
  persist(
    (set) => ({
      groups: [],
      observe: (ids) =>
        set((st) => {
          if (st.groups.some((group) => group.ids[0] === ids[0] && group.ids[1] === ids[1])) return st
          const kept = st.groups.filter((group) => !group.ids.some((id) => ids.includes(id)))
          return { groups: [...kept, { ids }] }
        }),
      forget: (sessionId) =>
        set((st) => {
          const kept = st.groups.filter((group) => !group.ids.includes(sessionId))
          return kept.length === st.groups.length ? st : { groups: kept }
        }),
      remove: (ids) =>
        set((st) => {
          const kept = st.groups.filter((group) => !(group.ids[0] === ids[0] && group.ids[1] === ids[1]))
          return kept.length === st.groups.length ? st : { groups: kept }
        }),
    }),
    {
      name: 'onething.session-groups',
      storage: createJSONStorage(() => localStorage),
    },
  ),
)

export function useSessionGroups(): readonly SessionPairEntry[] {
  const regions = useWorkbenchStore((st) => st.regions)
  const stored = useSessionGroupsStore((st) => st.groups)
  const current = useMemo(() => sessionSplitGroupOf(regions), [regions])
  const currentKey = current ? current.refId : null
  useEffect(() => {
    if (current) useSessionGroupsStore.getState().observe(current.ids)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey])
  return useMemo(() => sessionGroupsOf(regions, stored), [regions, stored])
}

export function unmergeSessionGroup(ids: readonly [string, string]): void {
  const groups = useSessionGroupsStore.getState()
  groups.remove(ids)
  const current = sessionSplitGroupOf(useWorkbenchStore.getState().regions)
  if (current && current.ids[0] === ids[0] && current.ids[1] === ids[1]) {
    useWorkbenchStore.getState().replaceRegionWithRef(sessionRefOf(ids[0]), CENTER_REGION)
  }
}
