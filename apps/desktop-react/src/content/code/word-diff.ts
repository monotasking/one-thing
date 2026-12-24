import type { TextRange } from './CodeText'

export interface WordChange {
  readonly alike: number
  readonly before: readonly TextRange[]
  readonly after: readonly TextRange[]
}

export interface PairedWords {
  readonly before: ReadonlyMap<number, readonly TextRange[]>
  readonly after: ReadonlyMap<number, readonly TextRange[]>
}

const WORDS = /[A-Za-z0-9_$]+|\s+|[^\sA-Za-z0-9_$]/g
const MOST_WORDS = 260
const NEAREST_LINES = 6
const ALIKE_ENOUGH = 0.5
const CLEARLY_BETTER = 0.12
const JOIN_GAP = 2
const MOSTLY_CHANGED = 0.7
const MOST_COMPARISONS = 4000

const solidLength = (text: string): number => text.replace(/\s/g, '').length

function push(ranges: [number, number][], start: number, length: number): void {
  const last = ranges.at(-1)
  if (last && last[1] === start) last[1] = start + length
  else ranges.push([start, start + length])
}

export function tidyRanges(text: string, ranges: readonly TextRange[]): readonly TextRange[] {
  const tidy: [number, number][] = []
  for (const [from, to] of ranges) {
    const piece = text.slice(from, to)
    const start = from + (piece.length - piece.trimStart().length)
    const end = to - (piece.length - piece.trimEnd().length)
    if (start >= end) continue
    const last = tidy.at(-1)
    if (last && start - last[1] <= JOIN_GAP) last[1] = end
    else tidy.push([start, end])
  }
  const changed = tidy.reduce((sum, [start, end]) => sum + end - start, 0)
  return changed > text.trim().length * MOSTLY_CHANGED ? [] : tidy
}

export function compareWords(before: string, after: string): WordChange | null {
  const a = before.match(WORDS) ?? []
  const b = after.match(WORDS) ?? []
  if (a.length === 0 || b.length === 0 || a.length > MOST_WORDS || b.length > MOST_WORDS) return null
  const width = b.length + 1
  const common = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i * width + j] = a[i] === b[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1])
    }
  }
  const gone: [number, number][] = []
  const fresh: [number, number][] = []
  let i = 0
  let j = 0
  let atOld = 0
  let atNew = 0
  let same = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      same += solidLength(a[i])
      atOld += a[i].length
      atNew += b[j].length
      i += 1
      j += 1
    } else if (j >= b.length || (i < a.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) {
      push(gone, atOld, a[i].length)
      atOld += a[i].length
      i += 1
    } else {
      push(fresh, atNew, b[j].length)
      atNew += b[j].length
      j += 1
    }
  }
  const longest = Math.max(solidLength(before), solidLength(after))
  return { alike: longest === 0 ? 0 : same / longest, before: gone, after: fresh }
}

export function pairChangedWords(before: readonly string[], after: readonly string[]): PairedWords {
  const oldWords = new Map<number, readonly TextRange[]>()
  const newWords = new Map<number, readonly TextRange[]>()
  if (before.length * Math.min(after.length, NEAREST_LINES) > MOST_COMPARISONS) return { before: oldWords, after: newWords }
  let from = 0
  before.forEach((line, index) => {
    let best: { change: WordChange; at: number } | null = null
    for (let at = from; at < Math.min(after.length, from + NEAREST_LINES); at += 1) {
      const change = compareWords(line, after[at])
      if (!change || change.alike <= ALIKE_ENOUGH) continue
      if (best === null || change.alike > best.change.alike + CLEARLY_BETTER) best = { change, at }
    }
    if (best === null) return
    oldWords.set(index, tidyRanges(line, best.change.before))
    newWords.set(best.at, tidyRanges(after[best.at], best.change.after))
    from = best.at + 1
  })
  return { before: oldWords, after: newWords }
}
