import type { ContentRef } from '../../workbench/kinds'

export const CHANGE_KIND = 'change'

const SEP = '|'
const SEP_ESCAPED = '%7C'

const encodeSide = (value: string): string => value.split(SEP).join(SEP_ESCAPED)
const decodeSide = (value: string): string => value.split(SEP_ESCAPED).join(SEP)

export function changeRef(root: string, path: string): ContentRef {
  return { kind: CHANGE_KIND, key: `${encodeSide(root)}${SEP}${encodeSide(path)}` }
}

export function changePartsOf(ref: ContentRef): { root: string; path: string } | null {
  if (ref.kind !== CHANGE_KIND) return null
  const at = ref.key.indexOf(SEP)
  if (at <= 0 || at === ref.key.length - 1) return null
  return {
    root: decodeSide(ref.key.slice(0, at)),
    path: decodeSide(ref.key.slice(at + SEP.length)),
  }
}

export function changeRootOf(ref: ContentRef): string | null {
  return changePartsOf(ref)?.root ?? null
}

export function changePathOf(ref: ContentRef): string | null {
  return changePartsOf(ref)?.path ?? null
}
