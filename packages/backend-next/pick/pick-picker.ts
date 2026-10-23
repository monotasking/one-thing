import { PICK_TIERS, type PickTier, type TextRange } from '@onething/contract/shapes'
import type { Logger } from '@onething/backend-next/logging'
import { matchText } from './pick-match.js'
import { normalizedCodes, prepareText, rangesOf, type PickText } from './pick-text.js'

export interface ReadingPack {
  readonly id: string
  readings(char: string): readonly string[]
}

export interface PickHit {
  readonly index: number
  readonly tier: PickTier
  readonly score: number
  readonly ranges: readonly TextRange[]
}

export interface PickOptions {
  readonly limit?: number
}

export interface PickerOptions {
  readonly log: Logger
  readonly textCacheLimit?: number
}

const PICK_TEXT_CACHE_LIMIT = 100_000

const READING_MAX_LENGTH = 32

interface RankedHit {
  readonly index: number
  readonly tier: PickTier
  readonly tierRank: number
  readonly score: number
  readonly start: number
  readonly length: number
  readonly text: PickText
  readonly units: readonly number[]
}

const byRank = (a: RankedHit, b: RankedHit): number => a.tierRank - b.tierRank || b.score - a.score || a.start - b.start || a.length - b.length || a.index - b.index

function startOf(text: PickText, units: readonly number[]): number {
  return Math.min(...units.map((unit) => (text.origin === null ? unit : text.origin.starts[unit])))
}

function keepTop(top: RankedHit[], hit: RankedHit, limit: number): void {
  if (top.length >= limit && (limit === 0 || byRank(hit, top[top.length - 1]) >= 0)) return
  let low = 0
  let high = top.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (byRank(top[middle], hit) <= 0) low = middle + 1
    else high = middle
  }
  top.splice(low, 0, hit)
  if (top.length > limit) top.pop()
}

export class Picker {
  private readonly packs = new Map<string, { readonly pack: ReadingPack; readonly origin: string }>()
  private readonly readingCache = new Map<number, readonly Int32Array[]>()
  private readonly textCache = new Map<string, PickText>()

  constructor(private readonly options: PickerOptions) {}

  registerReadingPack(pack: ReadingPack, origin: string): () => void {
    const existing = this.packs.get(pack.id)
    if (existing !== undefined) throw new Error(`读法包 ${pack.id} 已经由 ${existing.origin} 登记过,${origin} 不能再登记同名的`)
    const entry = { pack, origin }
    this.packs.set(pack.id, entry)
    this.forgetPrepared()
    return () => {
      if (this.packs.get(pack.id) !== entry) return
      this.packs.delete(pack.id)
      this.forgetPrepared()
    }
  }

  match(query: string, texts: readonly string[], options: PickOptions = {}): PickHit[] {
    const limit = options.limit === undefined ? texts.length : Math.max(0, Math.floor(options.limit))
    const terms = normalizedCodes(query)
    if (terms.length === 0) return texts.slice(0, limit).map((_, index) => ({ index, tier: 'char', score: 0, ranges: [] }))
    const ranked: RankedHit[] = []
    for (let index = 0; index < texts.length; index++) {
      const text = this.prepared(texts[index])
      const found = matchText(terms, text)
      if (found === null) continue
      const hit = { index, tier: found.tier, tierRank: PICK_TIERS.indexOf(found.tier), score: found.score, start: startOf(text, found.units), length: texts[index].length, text, units: found.units }
      if (limit < texts.length) keepTop(ranked, hit, limit)
      else ranked.push(hit)
    }
    if (limit >= texts.length) ranked.sort(byRank)
    return ranked.map((hit) => ({ index: hit.index, tier: hit.tier, score: hit.score, ranges: rangesOf(hit.text, hit.units) }))
  }

  private prepared(text: string): PickText {
    const cached = this.textCache.get(text)
    if (cached !== undefined) return cached
    if (this.textCache.size >= (this.options.textCacheLimit ?? PICK_TEXT_CACHE_LIMIT)) this.textCache.clear()
    const prepared = prepareText(text, this.readingsOf)
    this.textCache.set(text, prepared)
    return prepared
  }

  private readonly readingsOf = (code: number): readonly Int32Array[] => {
    const cached = this.readingCache.get(code)
    if (cached !== undefined) return cached
    const char = String.fromCodePoint(code)
    const seen = new Set<string>()
    const readings: Int32Array[] = []
    for (const { pack, origin } of this.packs.values()) {
      for (const reading of this.packReadings(pack, origin, char)) {
        const codes = normalizedCodes(reading)
        if (codes.length !== 1 || codes[0].length > READING_MAX_LENGTH) continue
        const key = codes[0].join(',')
        if (seen.has(key)) continue
        seen.add(key)
        readings.push(codes[0])
      }
    }
    this.readingCache.set(code, readings)
    return readings
  }

  private packReadings(pack: ReadingPack, origin: string, char: string): readonly string[] {
    try {
      return pack.readings(char)
    } catch (err) {
      this.options.log.warn('reading pack failed', { pack: pack.id, origin, char, err })
      return []
    }
  }

  private forgetPrepared(): void {
    this.readingCache.clear()
    this.textCache.clear()
  }
}
