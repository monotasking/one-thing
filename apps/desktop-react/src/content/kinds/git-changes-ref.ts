import type { ContentRef } from '../../workbench/kinds'
import { GIT_WORKTREE } from '../../data/git-source'

export const GIT_CHANGES_KIND = 'git-changes'

export interface GitChangesPlace {
  readonly workdir: string
  readonly target: string
  readonly from: string | null
  readonly name: string
  readonly pin?: string
}

export const worktreePlace = (workdir: string): GitChangesPlace => ({ workdir, target: GIT_WORKTREE, from: null, name: '' })

export function gitChangesRef({ workdir, target, from, name, pin }: GitChangesPlace): ContentRef {
  const parts = [workdir, target, from, target === GIT_WORKTREE ? '' : name]
  return { kind: GIT_CHANGES_KIND, key: JSON.stringify(pin === undefined ? parts : [...parts, pin]) }
}

export function gitChangesPlaceOf(ref: ContentRef): GitChangesPlace | null {
  if (ref.kind !== GIT_CHANGES_KIND) return null
  try {
    const [workdir, target, from, name, pin] = JSON.parse(ref.key) as unknown[]
    if (typeof workdir !== 'string' || typeof target !== 'string' || typeof name !== 'string') return null
    return { workdir, target, from: typeof from === 'string' ? from : null, name, ...(typeof pin === 'string' ? { pin } : {}) }
  } catch {
    return null
  }
}
