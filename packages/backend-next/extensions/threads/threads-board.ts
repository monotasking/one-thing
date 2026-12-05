import { clipChars } from '@onething/contract/session-turns'
import type { ThreadRow } from '@onething/contract/threads'

export const MISSING_ORDINAL = 0

const BOARD_COMPLETED_SHOWN = 3
export const BOARD_REASON_CHARS = 120
const BOARD_SUMMARY_CHARS = 80

const MINUTE_MS = 60_000

export function durationBucket(elapsedMs: number): string {
  const minutes = Math.floor(Math.max(0, elapsedMs) / MINUTE_MS)
  if (minutes < 5) return '< 5 min'
  if (minutes < 60) return `${Math.floor(minutes / 5) * 5} min`
  return `${Math.floor(minutes / 60)} h`
}

export function firstSentence(text: string): string {
  const flat = oneLine(text)
  const end = /[。！？!?]|\.(?=\s|$)/.exec(flat)
  return clipChars(end === null ? flat : flat.slice(0, end.index + 1), BOARD_SUMMARY_CHARS)
}

export function ordinalOf(ordinal: number | null | undefined): number {
  return ordinal ?? MISSING_ORDINAL
}

export function shortName(ordinal: number): string {
  return `T${ordinal}`
}

export function threadLabel(row: Pick<ThreadRow, 'ordinal' | 'title'>): string {
  const title = row.title === null ? '' : oneLine(row.title)
  return title.length === 0 ? shortName(row.ordinal) : `${shortName(row.ordinal)} ${title}`
}

export function threadLine(row: ThreadRow, now: number): string {
  const since = row.since === null ? '' : ` ${durationBucket(now - row.since)}`
  const reason = row.reason === undefined ? '' : `: ${clipChars(oneLine(row.reason), BOARD_REASON_CHARS)}`
  const summary = row.status === 'completed' && row.summary !== undefined ? ` (summary: ${firstSentence(row.summary)})` : ''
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
  return [...open, ...done].map((row) => threadLine(row, now)).join('\n')
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
