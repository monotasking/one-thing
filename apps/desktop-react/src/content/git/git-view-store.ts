import { create } from 'zustand'
import { NO_LOG_FILTER } from '../../data/git-source'
import type { GitLogFilter } from '../../data/git-source'

export interface GitView {
  readonly filter: GitLogFilter
  readonly selected: string | null
  readonly branchQuery: string
  readonly toggled: ReadonlySet<string>
  readonly closedDirs: ReadonlySet<string>
}

const FIRST_VIEW: GitView = { filter: NO_LOG_FILTER, selected: null, branchQuery: '', toggled: new Set(), closedDirs: new Set() }

interface GitViews {
  readonly byWorkdir: Readonly<Record<string, GitView>>
  readonly flat: boolean
  readonly setFlat: (flat: boolean) => void
  readonly change: (workdir: string, patch: Partial<GitView> | ((view: GitView) => Partial<GitView>)) => void
}

export const useGitViews = create<GitViews>((set) => ({
  byWorkdir: {},
  flat: false,
  setFlat: (flat) => set({ flat }),
  change: (workdir, patch) =>
    set((state) => {
      const view = state.byWorkdir[workdir] ?? FIRST_VIEW
      return { byWorkdir: { ...state.byWorkdir, [workdir]: { ...view, ...(typeof patch === 'function' ? patch(view) : patch) } } }
    }),
}))

export function useGitView(workdir: string): GitView {
  return useGitViews((state) => state.byWorkdir[workdir] ?? FIRST_VIEW)
}

export function toggledSet(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}
