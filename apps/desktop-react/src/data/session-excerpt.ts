import type { ChatSourceState } from './chat-backend'
import type { ProjectedMessage } from './chat-view-types'

const SOURCE_CHARS = 2000
const EXCERPT_CHARS = 240

export function plainExcerpt(markdown: string): string {
  const plain = markdown
    .slice(0, SOURCE_CHARS)
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]{0,3}(#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, '')
    .replace(/^[ \t:|-]*-[ \t:|-]*$/gm, ' ')
    .replace(/^[ \t]*\|(.*?)\|?[ \t]*$/gm, (_, cells: string) => cells.replace(/\|/g, ' '))
    .replace(/\*\*|~~|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = Array.from(plain)
  return chars.length > EXCERPT_CHARS ? chars.slice(0, EXCERPT_CHARS).join('') : plain
}

function lastTextOf(message: ProjectedMessage): string {
  const parts = message.contentParts ?? []
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]
    if (part?.type === 'text' && part.content.trim() !== '') return part.content
  }
  return message.content
}

export function lastUserExcerpt(state: ChatSourceState): string {
  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index]
    if (message?.role !== 'user') continue
    const text = plainExcerpt(message.content)
    if (text !== '') return text
  }
  return ''
}

export function lastReplyExcerpt(state: ChatSourceState): string {
  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index]
    if (message?.role === 'user') return ''
    if (message?.role !== 'assistant') continue
    const text = plainExcerpt(lastTextOf(message))
    if (text !== '') return text
  }
  return ''
}
