import type { ComponentType } from 'react'

export interface InlineMentionProps {
  readonly sessionId: string
  readonly match: RegExpExecArray
  readonly plain: boolean
}

export interface InlineMentionKind {
  readonly available: () => boolean
  readonly pattern: RegExp
  readonly Component: ComponentType<InlineMentionProps>
}

export type MentionPiece = { readonly text: string } | { readonly match: RegExpExecArray }

const slot: { current?: InlineMentionKind } = {}

export function registerInlineMention(kind: InlineMentionKind): () => void {
  slot.current = kind
  return () => {
    if (slot.current === kind) slot.current = undefined
  }
}

export function inlineMention(): InlineMentionKind | undefined {
  return slot.current?.available() ? slot.current : undefined
}

export function mentionPieces(text: string, growing: boolean): readonly MentionPiece[] {
  const kind = inlineMention()
  if (kind === undefined || !kind.pattern.test(text)) return [{ text }]
  const pieces: MentionPiece[] = []
  const pattern = new RegExp(kind.pattern.source, 'g')
  let from = 0
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const end = match.index + match[0].length
    if (growing && end === text.length) break
    if (match.index > from) pieces.push({ text: text.slice(from, match.index) })
    pieces.push({ match })
    from = end
  }
  if (from < text.length) pieces.push({ text: text.slice(from) })
  return pieces
}

export function wholeMention(text: string): RegExpExecArray | null {
  const match = inlineMention()?.pattern.exec(text.trim()) ?? null
  return match !== null && match[0] === text.trim() ? match : null
}
