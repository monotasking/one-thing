import { PICK_TIERS, type PickTier } from '@onething/contract/shapes'
import { READING_OTHER_CHARS_BIT, type PickText } from './pick-text.js'

export const PICK_SCORE = {
  match: 16,
  consecutive: 8,
  gapStart: 3,
  gapExtension: 1,
  readingPenalty: 4,
  initialPenalty: 8,
} as const

export interface PickTextMatch {
  readonly tier: PickTier
  readonly score: number
  readonly units: readonly number[]
}

interface TermAlignment {
  readonly score: number
  readonly units: readonly number[]
}

interface AlignBuffers {
  readonly best: Int32Array
  readonly from: Int32Array
  readonly taken: Uint8Array
  readonly gap: Int32Array
  readonly gapFrom: Int32Array
}

type TierIndex = 0 | 1 | 2

const NONE = -1_000_000_000

const SCRATCH_KEPT_CELLS = 1 << 20

const scratch: { buffers: AlignBuffers | null } = { buffers: null }

function buffersFor(cells: number): AlignBuffers {
  const current = scratch.buffers
  if (current !== null && current.best.length >= cells) return current
  const capacity = Math.max(cells, 2 * (current?.best.length ?? 512))
  const buffers = { best: new Int32Array(capacity), from: new Int32Array(capacity), taken: new Uint8Array(capacity), gap: new Int32Array(capacity), gapFrom: new Int32Array(capacity) }
  if (capacity <= SCRATCH_KEPT_CELLS) scratch.buffers = buffers
  return buffers
}

const pieceScore = (length: number): number => length * PICK_SCORE.match + (length - 1) * PICK_SCORE.consecutive

function hasCharSubsequence(term: Int32Array, codes: Int32Array): boolean {
  let at = 0
  for (let index = 0; index < codes.length && at < term.length; index++) {
    if (codes[index] === term[at]) at += 1
  }
  return at === term.length
}

function unitReadingHas(text: PickText, unit: number, code: number): boolean {
  const letters = text.readingLetters?.[unit] ?? 0
  if (letters === 0) return false
  if (code >= 97 && code <= 122) return (letters & (1 << (code - 97))) !== 0
  if ((letters & READING_OTHER_CHARS_BIT) === 0) return false
  return (text.readings?.[unit] ?? []).some((reading) => reading.includes(code))
}

function mayMatchWithReadings(term: Int32Array, text: PickText): boolean {
  let unit = 0
  for (const code of term) {
    while (unit < text.codes.length && !unitReadingHas(text, unit, code) && text.codes[unit] !== code) unit += 1
    if (unit === text.codes.length) return false
    if (!unitReadingHas(text, unit, code)) unit += 1
  }
  return true
}

function sharedPrefix(term: Int32Array, from: number, reading: Int32Array): number {
  let length = 0
  while (from + length < term.length && length < reading.length && term[from + length] === reading[length]) length += 1
  return length
}

function alignTerm(term: Int32Array, text: PickText, tier: TierIndex): TermAlignment | null {
  const m = term.length
  const n = text.codes.length
  if (m === 0 || n === 0) return null
  const { codes, bonus, readings } = text
  const { best, from, taken, gap, gapFrom } = buffersFor((m + 1) * n)
  best.fill(NONE, 0, (m + 1) * n)
  gap.fill(NONE, 0, (m + 1) * n)
  const place = (consumed: number, unit: number, score: number, previous: number, length: number): void => {
    const at = consumed * n + unit
    if (score <= best[at]) return
    best[at] = score
    from[at] = previous
    taken[at] = length
  }
  for (let unit = 0; unit < n; unit++) {
    for (let consumed = 1; consumed < m && unit >= 2; consumed++) {
      const at = consumed * n + unit
      const opened = best[at - 2] === NONE ? NONE : best[at - 2] - PICK_SCORE.gapStart
      const extended = gap[at - 1] === NONE ? NONE : gap[at - 1] - PICK_SCORE.gapExtension
      if (opened === NONE && extended === NONE) continue
      if (opened >= extended) {
        gap[at] = opened
        gapFrom[at] = unit - 2
      } else {
        gap[at] = extended
        gapFrom[at] = gapFrom[at - 1]
      }
    }
    for (let consumed = 0; consumed < m; consumed++) {
      const at = consumed * n + unit
      let lead = NONE
      let previous = -1
      if (consumed === 0) lead = bonus[unit]
      else {
        if (unit > 0 && best[at - 1] !== NONE) {
          lead = best[at - 1] + Math.max(bonus[unit], PICK_SCORE.consecutive)
          previous = unit - 1
        }
        if (gap[at] !== NONE && gap[at] + bonus[unit] > lead) {
          lead = gap[at] + bonus[unit]
          previous = gapFrom[at]
        }
      }
      if (lead === NONE) continue
      if (term[consumed] === codes[unit]) place(consumed + 1, unit, lead + PICK_SCORE.match, previous, 1)
      if (tier === 0 || readings === null) continue
      for (const reading of readings[unit]) {
        const shared = sharedPrefix(term, consumed, reading)
        if (shared === reading.length) place(consumed + shared, unit, lead + pieceScore(shared) - PICK_SCORE.readingPenalty, previous, shared)
        if (tier < 2) continue
        for (let length = 1; length <= Math.min(shared, reading.length - 1); length++) {
          place(consumed + length, unit, lead + pieceScore(length) - PICK_SCORE.initialPenalty, previous, length)
        }
      }
    }
  }
  let end = -1
  for (let unit = 0; unit < n; unit++) {
    if (best[m * n + unit] !== NONE && (end < 0 || best[m * n + unit] > best[m * n + end])) end = unit
  }
  if (end < 0) return null
  const units: number[] = []
  for (let consumed = m, unit = end; consumed > 0;) {
    const at = consumed * n + unit
    units.push(unit)
    consumed -= taken[at]
    unit = from[at]
  }
  return { score: best[m * n + end], units: units.reverse() }
}

function alignSingleChar(code: number, text: PickText): TermAlignment {
  let unit = -1
  for (let index = 0; index < text.codes.length; index++) {
    if (text.codes[index] === code && (unit < 0 || text.bonus[index] > text.bonus[unit])) unit = index
  }
  return { score: text.bonus[unit] + PICK_SCORE.match, units: [unit] }
}

function matchTerm(term: Int32Array, text: PickText): (TermAlignment & { readonly tier: TierIndex }) | null {
  if (hasCharSubsequence(term, text.codes)) {
    const direct = term.length === 1 ? alignSingleChar(term[0], text) : alignTerm(term, text, 0)
    return direct === null ? null : { ...direct, tier: 0 }
  }
  if (text.readings === null || !mayMatchWithReadings(term, text)) return null
  const whole = alignTerm(term, text, 1)
  if (whole !== null) return { ...whole, tier: 1 }
  const started = alignTerm(term, text, 2)
  return started === null ? null : { ...started, tier: 2 }
}

export function matchText(terms: readonly Int32Array[], text: PickText): PickTextMatch | null {
  let tier: TierIndex = 0
  let score = 0
  const units: number[] = []
  for (const term of terms) {
    const found = matchTerm(term, text)
    if (found === null) return null
    tier = Math.max(tier, found.tier) as TierIndex
    score += found.score
    units.push(...found.units)
  }
  return { tier: PICK_TIERS[tier], score, units }
}
