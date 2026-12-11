
export interface LyricRow {
  at: number
  end: number
  text: string
  interlude: boolean
}

const WORDLESS = /^[\s♪♫♩♬~～]*$/u

export const INTERLUDE_MIN_SEC = 6

const TAIL_SEC = 5

export function lyricRowsOf(
  lines: readonly { at: number; text: string }[],
  duration: number | undefined,
): LyricRow[] {
  const rows: LyricRow[] = []
  for (let i = 0; i < lines.length; i++) {
    const at = lines[i].at
    const next = lines[i + 1]?.at
    const tail = duration !== undefined && duration > at ? duration : at + TAIL_SEC
    const end = next !== undefined && next > at ? next : tail
    const text = lines[i].text ?? ''
    if (!WORDLESS.test(text)) {
      rows.push({ at, end, text, interlude: false })
    } else if (end - at >= INTERLUDE_MIN_SEC) {
      rows.push({ at, end, text: '', interlude: true })
    }
  }
  return rows
}

export function hasWords(rows: readonly LyricRow[]): boolean {
  return rows.some((row) => !row.interlude)
}

export function currentRowAt(rows: readonly LyricRow[], position: number | undefined): number {
  if (position === undefined) return -1
  let index = -1
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].at <= position) index = i
    else break
  }
  return index
}

const TAIL_GRACE_SEC = 0.6

export function fillOf(row: LyricRow, position: number | undefined): number {
  if (position === undefined) return 0
  const span = Math.max(0.1, row.end - row.at - TAIL_GRACE_SEC)
  return Math.max(0, Math.min(1, (position - row.at) / span))
}

export function nearestRowTo(
  rows: readonly LyricRow[],
  boxes: readonly { top: number; height: number }[],
  center: number,
): number {
  let best = -1
  let bestDistance = Number.POSITIVE_INFINITY
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].interlude) continue
    const box = boxes[i]
    if (!box) continue
    const distance = Math.abs(box.top + box.height / 2 - center)
    if (distance < bestDistance) {
      bestDistance = distance
      best = i
    }
  }
  return best
}

export type LyricState = 'none' | 'loading' | 'ready' | 'empty' | 'failed'

export function lyricStateOf(
  nowTitle: string | undefined,
  lyrics: { title: string; lines: readonly unknown[]; failed?: boolean } | null | undefined,
): LyricState {
  if (!nowTitle) return 'none'
  if (!lyrics || lyrics.title !== nowTitle) return 'loading'
  if (lyrics.lines.length > 0) return 'ready'
  return lyrics.failed ? 'failed' : 'empty'
}
