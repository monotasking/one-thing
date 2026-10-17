import type { ThreadRow } from '@onething/contract/threads'

const BOARD_COMPLETED_SHOWN = 3
const BOARD_REASON_CHARS = 120
const BOARD_SUMMARY_CHARS = 80

const MINUTE_MS = 60_000

export function durationBucket(elapsedMs: number): string {
  const minutes = Math.floor(Math.max(0, elapsedMs) / MINUTE_MS)
  if (minutes < 5) return '<5 分钟'
  if (minutes < 60) return `${Math.floor(minutes / 5) * 5} 分钟`
  return `${Math.floor(minutes / 60)} 小时`
}

export function firstSentence(text: string): string {
  const flat = oneLine(text)
  const end = /[。！？!?]|\.(?=\s|$)/.exec(flat)
  return clip(end === null ? flat : flat.slice(0, end.index + 1), BOARD_SUMMARY_CHARS)
}

export function threadLabel(row: Pick<ThreadRow, 'ordinal' | 'title'>): string {
  const title = row.title === null ? '' : oneLine(row.title)
  return title.length === 0 ? `T${row.ordinal}` : `T${row.ordinal} ${title}`
}

export function threadLine(row: ThreadRow, now: number): string {
  const since = row.since === null ? '' : ` ${durationBucket(now - row.since)}`
  const reason = row.reason === undefined ? '' : `:${clip(oneLine(row.reason), BOARD_REASON_CHARS)}`
  const summary = row.status === 'completed' && row.summary !== undefined ? `(摘要:${firstSentence(row.summary)})` : ''
  return `${threadLabel(row)} — ${row.status}${since}${reason}${summary}`
}

export function renderBoard(rows: readonly ThreadRow[], now: number): string | null {
  if (rows.length === 0) return null
  const byOrdinal = (a: ThreadRow, b: ThreadRow): number => a.ordinal - b.ordinal
  const open = rows.filter((row) => row.status !== 'completed').sort(byOrdinal)
  const done = rows
    .filter((row) => row.status === 'completed')
    .sort((a, b) => (b.since ?? 0) - (a.since ?? 0) || b.ordinal - a.ordinal)
    .slice(0, BOARD_COMPLETED_SHOWN)
    .sort(byOrdinal)
  return [...open, ...done].map((row) => `\n  ${threadLine(row, now)}`).join('')
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function clip(text: string, chars: number): string {
  return text.length <= chars ? text : `${text.slice(0, chars - 1)}…`
}
