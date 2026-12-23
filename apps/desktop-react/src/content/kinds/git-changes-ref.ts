import type { ContentRef } from '../../workbench/kinds'

export const GIT_CHANGES_KIND = 'git-changes'

export interface GitChangesPlace {
  readonly workdir: string
  readonly target: string
  readonly from: string | null
  readonly name: string
}

export function gitChangesRef(place: GitChangesPlace): ContentRef {
  return { kind: GIT_CHANGES_KIND, key: JSON.stringify([place.workdir, place.target, place.from, place.name]) }
}

export function gitChangesPlaceOf(ref: ContentRef): GitChangesPlace | null {
  if (ref.kind !== GIT_CHANGES_KIND) return null
  try {
    const [workdir, target, from, name] = JSON.parse(ref.key) as unknown[]
    if (typeof workdir !== 'string' || typeof target !== 'string' || typeof name !== 'string') return null
    return { workdir, target, from: typeof from === 'string' ? from : null, name }
  } catch {
    return null
  }
}
