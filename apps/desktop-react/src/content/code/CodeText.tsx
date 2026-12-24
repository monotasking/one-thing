import { memo } from 'react'
import type { ReactNode } from 'react'
import type { ThemedToken } from 'shiki/types'

export type TextRange = readonly [start: number, end: number]

const BOLD = 2

function cutByRanges(content: string, offset: number, ranges: readonly TextRange[]): ReactNode {
  const pieces: ReactNode[] = []
  let at = 0
  for (const [start, end] of ranges) {
    const from = Math.max(at, start - offset)
    const to = Math.min(content.length, end - offset)
    if (to <= from) continue
    if (from > at) pieces.push(content.slice(at, from))
    pieces.push(<mark key={from}>{content.slice(from, to)}</mark>)
    at = to
  }
  if (at === 0) return content
  if (at < content.length) pieces.push(content.slice(at))
  return pieces
}

export const CodeText = memo(function CodeText({ text, tokens, ranges = [] }: { text: string; tokens?: readonly ThemedToken[]; ranges?: readonly TextRange[] }) {
  if (!tokens) return cutByRanges(text, 0, ranges)
  let offset = 0
  return tokens.map((token) => {
    const start = offset
    offset += token.content.length
    return (
      <span key={start} style={{ color: token.color, ...((token.fontStyle ?? 0) & BOLD ? { fontWeight: 600 } : {}) }}>
        {cutByRanges(token.content, start, ranges)}
      </span>
    )
  })
})
