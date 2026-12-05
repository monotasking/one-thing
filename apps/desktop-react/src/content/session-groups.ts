import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { useWorkbenchStore } from '../workbench/store'
import { CENTER_REGION } from '../workbench/regions'
import { sessionRefOf } from './session-ref'
import { sessionGroupsOf, sessionSplitGroupOf, type SessionPairEntry } from './session-pairs'

/**
 * **分屏合并组的那本账**(2026-11-18)。
 *
 * 用户口径:「合并的 A+B 要像一个 session」。所以「这两条会话是一个合并项」
 * 不能只在分屏正开着的时候成立 —— 他选择了另一个 session C 之后，AB 的拼贴
 * 已经不在屏上，但列表里仍应有一个 AB item；点它再回到 A+B 分屏。
 *
 * 这本账就是那句话的落点：看见中央区出现 A+B 两片叶 → 记下 `[A,B]`；列表读
 * 这本账 + 当前树，合成合并项。新组与旧组重叠时（A+B 之后又拖成 B+C），
 * 新的替换旧的。
 *
 * 它按 localStorage 持久化，与 `split-prefs` 同一条理由：这是用户摆好的家具，
 * 重启后不该消失。内容不认识的 session id 由列表那边的卡片存在性兜底 ——
 * 一条已被删掉的会话不会因为账上还留着它而出现在屏幕上。
 */
export interface StoredSessionGroup {
  readonly ids: readonly [string, string]
}

interface SessionGroupsStore {
  groups: StoredSessionGroup[]
  /** 看见一个分屏组:记下来;与它重叠的旧组让位。 */
  observe: (ids: readonly [string, string]) => void
  /** 一条会话被删:把它参与的所有组一起摘掉。 */
  forget: (sessionId: string) => void
  /** 用户点「拆开合并」:只摘这一组,别的不动。 */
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

/**
 * 会话列表读的那一份：当前树里的合并组 ∪ 账上记着的分屏组。
 *
 * 观察写在 effect 里：渲染只读，写账是「这一刻看见了一个分屏」的副作用。
 */
export function useSessionGroups(): readonly SessionPairEntry[] {
  const regions = useWorkbenchStore((st) => st.regions)
  const stored = useSessionGroupsStore((st) => st.groups)
  const current = useMemo(() => sessionSplitGroupOf(regions), [regions])
  const currentKey = current ? current.refId : null
  useEffect(() => {
    if (current) useSessionGroupsStore.getState().observe(current.ids)
    // 只按「组换了没有」记;同一条组重渲染不该重复写账。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey])
  return useMemo(() => sessionGroupsOf(regions, stored), [regions, stored])
}

/**
 * **拆开一个合并组**(2026-11-18)。菜单里那一项的唯一动作:
 *  · 先从账上摘掉这一组（列表里两条会话回到各自独立）；
 *  · 如果分屏此刻正开着，把它收成左格单叶 —— 左格留下，右格回到列表。
 *
 * 它不删会话、不问 `beforeClose`：只取消「这两条是一个打开项」这层关系。
 */
export function unmergeSessionGroup(ids: readonly [string, string]): void {
  const groups = useSessionGroupsStore.getState()
  groups.remove(ids)
  const current = sessionSplitGroupOf(useWorkbenchStore.getState().regions)
  if (current && current.ids[0] === ids[0] && current.ids[1] === ids[1]) {
    useWorkbenchStore.getState().replaceRegionWithRef(sessionRefOf(ids[0]), CENTER_REGION)
  }
}
