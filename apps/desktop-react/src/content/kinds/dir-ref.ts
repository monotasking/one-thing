import type { ContentRef } from '../../workbench/kinds'

export const DIR_KIND = 'dir'

export function normalizeDirPath(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed === '' && path.startsWith('/') ? '/' : trimmed
}

export const dirRef = (path: string): ContentRef => ({ kind: DIR_KIND, key: path })

export function dirPathOf(ref: ContentRef): string | null {
  return ref.kind === DIR_KIND ? ref.key : null
}
