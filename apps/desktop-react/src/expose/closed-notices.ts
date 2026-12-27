import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

const KEPT = 400

interface ClosedNotices {
  readonly faults: readonly string[]
  readonly cards: readonly string[]
  readonly closeFaults: (ids: readonly string[]) => void
  readonly closeCard: (id: string) => void
}

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string').slice(-KEPT) : []

const added = (list: readonly string[], ids: readonly string[]): readonly string[] =>
  [...list.filter((id) => !ids.includes(id)), ...ids].slice(-KEPT)

export const useClosedNotices = create<ClosedNotices>()(
  persist(
    (set) => ({
      faults: [],
      cards: [],
      closeFaults: (ids) => set((st) => ({ faults: added(st.faults, ids) })),
      closeCard: (id) => set((st) => ({ cards: added(st.cards, [id]) })),
    }),
    {
      name: 'onething.closed-notices',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ faults, cards }) => ({ faults, cards }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<ClosedNotices>
        return { ...current, faults: strings(saved.faults), cards: strings(saved.cards) }
      },
    },
  ),
)
