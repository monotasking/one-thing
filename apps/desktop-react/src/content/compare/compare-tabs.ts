import { create } from 'zustand'

export type Landing = 'first' | 'last' | { readonly line: number }

export interface CompareTab {
  readonly path: string | null
  readonly landing: Landing | null
  readonly top: number
}

const UNTOUCHED: CompareTab = { path: null, landing: 'first', top: 0 }

const useCompareTabs = create<{ readonly byTab: Readonly<Record<string, CompareTab>> }>(() => ({ byTab: {} }))

function change(tab: string, next: (now: CompareTab) => CompareTab): void {
  useCompareTabs.setState(({ byTab }) => ({ byTab: { ...byTab, [tab]: next(byTab[tab] ?? UNTOUCHED) } }))
}

export const useCompareTab = (tab: string): CompareTab => useCompareTabs((state) => state.byTab[tab] ?? UNTOUCHED)

export const compareTabOf = (tab: string): CompareTab => useCompareTabs.getState().byTab[tab] ?? UNTOUCHED

export function showInTab(tab: string, path: string, landing: Landing = 'first'): void {
  change(tab, () => ({ path, landing, top: 0 }))
}

export function landedInTab(tab: string, path: string): void {
  change(tab, (now) => ({ ...now, path, landing: null }))
}

export function leftTabAt(tab: string, path: string, top: number): void {
  if (compareTabOf(tab).path === path) change(tab, (now) => ({ ...now, top }))
}
