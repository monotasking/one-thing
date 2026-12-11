import { parseRefId, refId } from '../../workbench/kinds'
import type { ContentRef } from '../../workbench/kinds'


export const PAIR_KIND = 'pair'

export const PAIR_JOIN = ' ⫽ '

const SEP = '|'
const SEP_ESCAPED = '%7C'

const encodeSide = (id: string): string => id.split(SEP).join(SEP_ESCAPED)
const decodeSide = (id: string): string => id.split(SEP_ESCAPED).join(SEP)

export function pairKeyOf(a: ContentRef, b: ContentRef): string {
  return `${encodeSide(refId(a))}${SEP}${encodeSide(refId(b))}`
}

export function pairRefOf(a: ContentRef, b: ContentRef): ContentRef {
  return { kind: PAIR_KIND, key: pairKeyOf(a, b) }
}

export function pairPartsOf(ref: ContentRef): [ContentRef, ContentRef] | null {
  if (ref.kind !== PAIR_KIND) return null
  const at = ref.key.indexOf(SEP)
  if (at <= 0 || at === ref.key.length - 1) return null
  const a = parseRefId(decodeSide(ref.key.slice(0, at)))
  const b = parseRefId(decodeSide(ref.key.slice(at + 1)))
  if (!a || !b) return null
  return [a, b]
}
