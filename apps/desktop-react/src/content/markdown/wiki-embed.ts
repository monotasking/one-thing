
import { isImageTarget } from './image-target'

export type WikiEmbedPiece =
  | { type: 'text'; text: string }
  | { type: 'embed'; target: string; tail?: string }

export function isImageEmbedTarget(target: string): boolean {
  return isImageTarget(target)
}

export function splitWikiEmbeds(value: string): WikiEmbedPiece[] {
  if (!value.includes('![[')) return [{ type: 'text', text: value }]
  const out: WikiEmbedPiece[] = []
  let cursor = 0
  const embed = /!\[\[([^\]\n]*)\]\]/g
  for (let match = embed.exec(value); match !== null; match = embed.exec(value)) {
    const [whole, inner = ''] = match
    const bar = inner.indexOf('|')
    const rawTarget = (bar === -1 ? inner : inner.slice(0, bar)).trim()
    const tail = bar === -1 ? '' : inner.slice(bar + 1).trim()
    const target = rawTarget.split('#')[0]?.trim() ?? ''
    if (!target || !isImageEmbedTarget(target)) continue
    if (match.index > cursor) out.push({ type: 'text', text: value.slice(cursor, match.index) })
    out.push({ type: 'embed', target, ...(tail ? { tail } : {}) })
    cursor = match.index + whole.length
  }
  if (cursor === 0) return [{ type: 'text', text: value }]
  if (cursor < value.length) out.push({ type: 'text', text: value.slice(cursor) })
  return out
}
