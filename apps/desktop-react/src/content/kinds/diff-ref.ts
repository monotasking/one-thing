import type { ContentRef } from '../../workbench/kinds'

export const DIFF_KIND = 'diff'

export const diffRef = (workdir: string): ContentRef => ({ kind: DIFF_KIND, key: workdir })

export function diffWorkdirOf(ref: ContentRef): string | null {
  return ref.kind === DIFF_KIND ? ref.key : null
}
