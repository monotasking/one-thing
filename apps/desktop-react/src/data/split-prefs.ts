import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import {
  foldFlatIntoDefaultSpace,
  spreadSpace,
  stashSpace,
  type PerSpaceSpec,
  type PerSpaceState,
} from '../workspace/per-space'
import { DEFAULT_SPACE_ID } from '../workspace/types'


export const FILES_SPLIT_ID = 'files'

export const CHANGES_SPLIT_ID = 'changes'

export const GIT_TREE_SPLIT_ID = 'git-tree'
export const GIT_DETAIL_SPLIT_ID = 'git-detail'

export const DEFAULT_SPLIT_RATIOS: Record<string, number> = {
  [FILES_SPLIT_ID]: 45,
  [CHANGES_SPLIT_ID]: 32,
  [GIT_TREE_SPLIT_ID]: 22,
  [GIT_DETAIL_SPLIT_ID]: 75,
}

export const SPLIT_MIN = 15
export const SPLIT_MAX = 85

interface SplitFurniture {
  ratios: Record<string, number>
}

interface SplitPrefsStore extends SplitFurniture, PerSpaceState<SplitFurniture> {
  setRatio: (id: string, ratio: number) => void
}

export const SPLIT_PER_SPACE: PerSpaceSpec<SplitPrefsStore, SplitFurniture> = {
  pick: (st) => ({ ratios: st.ratios }),
  factory: () => ({ ratios: {} }),
}

function clampRatio(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(value)))
}

export const useSplitPrefs = create<SplitPrefsStore>()(
  persist(
    (set) => ({
      ratios: {},
      byWorkspace: {},
      setRatio: (id, ratio) =>
        set((st) => ({
          ratios: { ...st.ratios, [id]: clampRatio(ratio, DEFAULT_SPLIT_RATIOS[id] ?? 50) },
        })),
    }),
    {
      name: 'onething.split',
      version: 2,
      migrate: (persisted, version) => {
        if (version >= 2 || !persisted || typeof persisted !== 'object') return persisted
        return foldFlatIntoDefaultSpace<SplitFurniture>(
          persisted as Record<string, unknown>,
          ['ratios'],
          DEFAULT_SPACE_ID,
        )
      },
      storage: createJSONStorage(() => localStorage),
      merge: (persisted, current) => {
        const byWorkspace = ((persisted as Partial<SplitPrefsStore> | undefined)?.byWorkspace
          ?? {}) as Record<string, SplitFurniture>
        const clamped: Record<string, SplitFurniture> = {}
        for (const [spaceId, furniture] of Object.entries(byWorkspace)) {
          const saved = furniture?.ratios
          const ratios: Record<string, number> = {}
          if (saved && typeof saved === 'object') {
            for (const [id, value] of Object.entries(saved)) {
              ratios[id] = clampRatio(value, DEFAULT_SPLIT_RATIOS[id] ?? 50)
            }
          }
          clamped[spaceId] = { ratios }
        }
        return { ...current, byWorkspace: clamped, ...spreadSpace(clamped, SPLIT_PER_SPACE) }
      },
      partialize: (st) => ({ byWorkspace: stashSpace(st, st.byWorkspace, SPLIT_PER_SPACE) }),
    },
  ),
)

export function useSplitRatio(id: string): number {
  return useSplitPrefs((st) => st.ratios[id] ?? DEFAULT_SPLIT_RATIOS[id] ?? 50)
}
