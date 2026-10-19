import type { FoldedAssistantMessage, FoldedMessage, FoldedUserMessage } from './session-fold.js'
import type { Inline, Ref } from './shapes.js'

export interface SessionTurn {
  readonly id: string
  readonly time: number
  readonly user: FoldedUserMessage | null
  readonly assistants: readonly FoldedAssistantMessage[]
}

export function turnsOf(messages: readonly FoldedMessage[]): SessionTurn[] {
  const turns: Array<{ user: FoldedUserMessage | null; assistants: FoldedAssistantMessage[] }> = []
  for (const message of messages) {
    if (message.deleted) continue
    if (message.role === 'user') {
      turns.push({ user: message, assistants: [] })
      continue
    }
    const current = turns.at(-1)
    if (current === undefined) turns.push({ user: null, assistants: [message] })
    else current.assistants.push(message)
  }
  return turns.map((turn) => {
    const opener = turn.user ?? turn.assistants[0]
    return { id: opener.id, time: opener.time, user: turn.user, assistants: turn.assistants }
  })
}

export function turnIndexOf(turns: readonly SessionTurn[], messageId: string): number {
  return turns.findIndex((turn) => turn.id === messageId || turn.assistants.some((assistant) => assistant.id === messageId))
}

const FAILURE_REASON_CHARS = 60

export function finalTextOf(message: FoldedAssistantMessage): string {
  const texts = message.parts.flatMap((part) => (part.kind === 'text' && typeof part.content === 'string' ? [{ requestIndex: part.requestIndex, text: part.content }] : []))
  const last = texts.at(-1)?.requestIndex
  return texts.filter((part) => part.requestIndex === last).map((part) => part.text).join('')
}

export function failureReply(reason: string): string {
  const first = reason.split(/[。.!！?？\n]/).map((piece) => piece.trim()).find((piece) => piece.length > 0) ?? reason.trim()
  const short = Array.from(first).slice(0, FAILURE_REASON_CHARS).join('')
  return `这一轮没成:${short.length > 0 ? short : '原因不明'}`
}

export function firstLineOf(text: string): string {
  return text.split('\n').map((line) => line.trim()).find((line) => line.length > 0) ?? ''
}

export function clipChars(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}

export function formatLocalTime(ms: number): string {
  const date = new Date(ms)
  return `${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`
}

export function blobPlaceholder(bytes: number): string {
  return `[长文本 ${bytes} 字节,存在 blob 里,这里读不到]`
}

export function contentText(content: Inline | Ref): string {
  if (typeof content === 'string') return content
  return blobPlaceholder('ref' in content ? content.ref.bytes : content.bytes)
}

function twoDigits(n: number): string {
  return String(n).padStart(2, '0')
}
