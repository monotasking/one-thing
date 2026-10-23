import type { TextRange } from '@onething/contract/shapes'

export type PickCharClass = 'white' | 'delimiter' | 'punctuation' | 'lower' | 'upper' | 'number' | 'letter'

export const PICK_BONUS = {
  afterWhite: 10,
  afterDelimiter: 9,
  afterPunctuation: 8,
  caseOrScriptChange: 7,
  onSeparator: 8,
} as const

export type ReadingsOf = (code: number) => readonly Int32Array[]

export interface PickText {
  readonly length: number
  readonly codes: Int32Array
  readonly bonus: Uint8Array
  readonly origin: { readonly starts: Uint32Array; readonly ends: Uint32Array } | null
  readonly readings: ReadonlyArray<readonly Int32Array[]> | null
  readonly readingLetters: Int32Array | null
}

export const READING_OTHER_CHARS_BIT = 1 << 26

interface Units {
  readonly codes: number[]
  readonly classes: PickCharClass[]
  readonly starts: number[]
  readonly ends: number[]
}

const ASCII_ONLY = /^[\x00-\x7f]*$/
const ASCII_DELIMITERS = new Set(['/', '\\', ':', ';', ',', '|'].map((char) => char.charCodeAt(0)))
const graphemes: { segmenter: Intl.Segmenter | null } = { segmenter: null }

function asciiClass(code: number): PickCharClass {
  if (code >= 97 && code <= 122) return 'lower'
  if (code >= 65 && code <= 90) return 'upper'
  if (code >= 48 && code <= 57) return 'number'
  if (code === 32 || (code >= 9 && code <= 13)) return 'white'
  if (ASCII_DELIMITERS.has(code)) return 'delimiter'
  return 'punctuation'
}

function classOf(char: string): PickCharClass {
  const code = char.codePointAt(0) ?? 0
  if (code < 128) return asciiClass(code)
  if (/^\s$/u.test(char)) return 'white'
  if (/^[\p{Lu}\p{Lt}]$/u.test(char)) return 'upper'
  if (/^\p{Ll}$/u.test(char)) return 'lower'
  if (/^\p{N}$/u.test(char)) return 'number'
  if (/^[\p{L}\p{M}]$/u.test(char)) return 'letter'
  return 'punctuation'
}

const isWord = (cls: PickCharClass): boolean => cls === 'lower' || cls === 'upper' || cls === 'number' || cls === 'letter'

const isCased = (cls: PickCharClass): boolean => cls === 'lower' || cls === 'upper'

export function bonusFor(previous: PickCharClass, current: PickCharClass): number {
  if (!isWord(current)) return PICK_BONUS.onSeparator
  if (previous === 'white') return PICK_BONUS.afterWhite
  if (previous === 'delimiter') return PICK_BONUS.afterDelimiter
  if (previous === 'punctuation') return PICK_BONUS.afterPunctuation
  if (previous === 'lower' && current === 'upper') return PICK_BONUS.caseOrScriptChange
  if (previous !== 'number' && current === 'number') return PICK_BONUS.caseOrScriptChange
  if ((previous === 'letter' && isCased(current)) || (isCased(previous) && current === 'letter')) return PICK_BONUS.caseOrScriptChange
  return 0
}

function segmenter(): Intl.Segmenter {
  graphemes.segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  return graphemes.segmenter
}

function pushUnits(units: Units, normalized: string, start: number, end: number): void {
  for (const char of normalized) {
    const cls = classOf(char)
    for (const lower of char.toLowerCase()) {
      units.codes.push(lower.codePointAt(0) ?? 0)
      units.classes.push(cls)
      units.starts.push(start)
      units.ends.push(end)
    }
  }
}

function unitsOf(text: string): Units {
  const units: Units = { codes: [], classes: [], starts: [], ends: [] }
  if (text.normalize('NFKC') === text) {
    for (let index = 0; index < text.length;) {
      const code = text.codePointAt(index) ?? 0
      const width = code > 0xffff ? 2 : 1
      pushUnits(units, String.fromCodePoint(code), index, index + width)
      index += width
    }
    return units
  }
  for (const { segment, index } of segmenter().segment(text)) pushUnits(units, segment.normalize('NFKC'), index, index + segment.length)
  return units
}

function prepareAscii(text: string): PickText {
  const codes = new Int32Array(text.length)
  const bonus = new Uint8Array(text.length)
  let previous: PickCharClass = 'white'
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    const cls = asciiClass(code)
    codes[index] = code >= 65 && code <= 90 ? code + 32 : code
    bonus[index] = bonusFor(previous, cls)
    previous = cls
  }
  return { length: text.length, codes, bonus, origin: null, readings: null, readingLetters: null }
}

function readingLettersOf(readings: readonly Int32Array[]): number {
  let mask = 0
  for (const reading of readings) {
    for (const code of reading) mask |= code >= 97 && code <= 122 ? 1 << (code - 97) : READING_OTHER_CHARS_BIT
  }
  return mask
}

export function prepareText(text: string, readingsOf: ReadingsOf): PickText {
  if (ASCII_ONLY.test(text)) return prepareAscii(text)
  const units = unitsOf(text)
  const count = units.codes.length
  const bonus = new Uint8Array(count)
  const readings: Array<readonly Int32Array[]> = new Array<readonly Int32Array[]>(count)
  const readingLetters = new Int32Array(count)
  let anyReadings = false
  for (let index = 0; index < count; index++) {
    bonus[index] = bonusFor(index === 0 ? 'white' : units.classes[index - 1], units.classes[index])
    const unitReadings = units.codes[index] < 128 ? [] : readingsOf(units.codes[index])
    readings[index] = unitReadings
    if (unitReadings.length === 0) continue
    readingLetters[index] = readingLettersOf(unitReadings)
    anyReadings = true
  }
  return {
    length: text.length,
    codes: Int32Array.from(units.codes),
    bonus,
    origin: { starts: Uint32Array.from(units.starts), ends: Uint32Array.from(units.ends) },
    readings: anyReadings ? readings : null,
    readingLetters: anyReadings ? readingLetters : null,
  }
}

export function normalizedCodes(text: string): Int32Array[] {
  const units = unitsOf(text)
  const terms: Int32Array[] = []
  const term: number[] = []
  for (let index = 0; index <= units.codes.length; index++) {
    if (index < units.codes.length && units.classes[index] !== 'white') {
      term.push(units.codes[index])
      continue
    }
    if (term.length > 0) terms.push(Int32Array.from(term.splice(0)))
  }
  return terms
}

export function rangesOf(text: PickText, units: readonly number[]): TextRange[] {
  const spans = units
    .map((unit) => (text.origin === null ? { start: unit, end: unit + 1 } : { start: text.origin.starts[unit], end: text.origin.ends[unit] }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: TextRange[] = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last !== undefined && span.start <= last.end) merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, span.end) }
    else merged.push(span)
  }
  return merged
}
