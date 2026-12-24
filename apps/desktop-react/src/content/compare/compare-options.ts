import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { SpaceRule } from './compare-layout'

export interface CompareOptions {
  readonly view: 'split' | 'merged'
  readonly spaces: SpaceRule
  readonly marks: 'words' | 'lines'
  readonly foldSame: boolean
}

const FACTORY: CompareOptions = { view: 'split', spaces: 'exact', marks: 'words', foldSame: false }

const CHOICES = {
  view: ['split', 'merged'],
  spaces: ['exact', 'ends', 'all'],
  marks: ['words', 'lines'],
  foldSame: [true, false],
} as const satisfies { [K in keyof CompareOptions]: readonly CompareOptions[K][] }

export function readOptions(saved: unknown): CompareOptions {
  const given = (saved ?? {}) as Record<string, unknown>
  const pick = <K extends keyof CompareOptions>(key: K): CompareOptions[K] =>
    (CHOICES[key] as readonly unknown[]).includes(given[key]) ? (given[key] as CompareOptions[K]) : FACTORY[key]
  return { view: pick('view'), spaces: pick('spaces'), marks: pick('marks'), foldSame: pick('foldSame') }
}

export const useCompareOptions = create<CompareOptions & { readonly choose: (patch: Partial<CompareOptions>) => void }>()(
  persist((set) => ({ ...FACTORY, choose: (patch) => set(patch) }), {
    name: 'onething.compare',
    version: 1,
    storage: createJSONStorage(() => localStorage),
    partialize: ({ view, spaces, marks, foldSame }) => ({ view, spaces, marks, foldSame }),
    merge: (saved, fresh) => ({ ...fresh, ...readOptions(saved) }),
  }),
)
