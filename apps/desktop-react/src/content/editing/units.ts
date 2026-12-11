
export type UnitType = 'heading' | 'task' | 'bullet' | 'ordered' | 'quote' | 'para' | 'code'

interface UnitBase {
  readonly type: UnitType
  readonly start: number
  readonly end: number
}

export interface HeadingUnit extends UnitBase { readonly type: 'heading'; readonly level: 1 | 2 | 3 }
export interface ListUnit extends UnitBase {
  readonly type: 'task' | 'bullet' | 'ordered'
  readonly indent: number
  readonly marker: string
  readonly num: number
  readonly done: boolean
  readonly content: string
}
export interface QuoteUnit extends UnitBase { readonly type: 'quote' }
export interface ParaUnit extends UnitBase { readonly type: 'para' }
export interface CodeUnit extends UnitBase {
  readonly type: 'code'
  readonly lang: string
  readonly open: string
  readonly close: string | null
  readonly body: string
}

export type Unit = HeadingUnit | ListUnit | QuoteUnit | ParaUnit | CodeUnit

const HEADING = /^(#{1,6})\s+(.*)$/
const TASK = /^(\s*)([-*+])\s+\[( |x|X)\]\s?(.*)$/
const BULLET = /^(\s*)([-*+])\s+(.*)$/
const ORDERED = /^(\s*)(\d+)([.)])\s+(.*)$/
const QUOTE = /^>\s?(.*)$/
const FENCE = /^(`{3,}|~{3,})(.*)$/

export function startsBlock(line: string): boolean {
  return HEADING.test(line) || BULLET.test(line) || ORDERED.test(line) || QUOTE.test(line) || FENCE.test(line)
}

export function isList(unit: Unit): unit is ListUnit {
  return unit.type === 'task' || unit.type === 'bullet' || unit.type === 'ordered'
}

export function parseUnits(lines: readonly string[], draft?: number): Unit[] {
  const units: Unit[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    let m: RegExpMatchArray | null
    if (!line.trim()) {
      if (i === draft) units.push({ type: 'para', start: i, end: i })
      i++
      continue
    }
    if ((m = line.match(FENCE))) {
      const fence = m[1]
      let j = i + 1
      while (j < lines.length && !lines[j].startsWith(fence[0].repeat(fence.length))) j++
      const closed = j < lines.length
      units.push({
        type: 'code', start: i, end: closed ? j : lines.length - 1, lang: m[2].trim(),
        open: line, close: closed ? lines[j] : null, body: lines.slice(i + 1, closed ? j : lines.length).join('\n'),
      })
      i = closed ? j + 1 : lines.length
      continue
    }
    if ((m = line.match(HEADING))) {
      units.push({ type: 'heading', start: i, end: i, level: Math.min(3, m[1].length) as 1 | 2 | 3 })
      i++
      continue
    }
    if ((m = line.match(TASK))) {
      units.push({ type: 'task', start: i, end: i, indent: m[1].length, marker: m[2], num: 0, done: m[3] !== ' ', content: m[4] })
      i++
      continue
    }
    if ((m = line.match(BULLET))) {
      units.push({ type: 'bullet', start: i, end: i, indent: m[1].length, marker: m[2], num: 0, done: false, content: m[3] })
      i++
      continue
    }
    if ((m = line.match(ORDERED))) {
      units.push({ type: 'ordered', start: i, end: i, indent: m[1].length, marker: m[3], num: Number(m[2]), done: false, content: m[4] })
      i++
      continue
    }
    if (QUOTE.test(line)) {
      let j = i
      while (j < lines.length && QUOTE.test(lines[j])) j++
      units.push({ type: 'quote', start: i, end: j - 1 })
      i = j
      continue
    }
    let j = i
    while (j < lines.length && lines[j].trim() && (j === i || !startsBlock(lines[j]))) j++
    units.push({ type: 'para', start: i, end: j - 1 })
    i = j
  }
  return units
}

export function prefixOf(unit: ListUnit): string {
  const indent = ' '.repeat(unit.indent)
  if (unit.type === 'ordered') return `${indent}${unit.num}${unit.marker} `
  return `${indent}${unit.marker} ${unit.type === 'task' ? `[${unit.done ? 'x' : ' '}] ` : ''}`
}

export function continuedPrefix(unit: ListUnit): string {
  const indent = ' '.repeat(unit.indent)
  if (unit.type === 'ordered') return `${indent}${unit.num + 1}${unit.marker} `
  return `${indent}${unit.marker} ${unit.type === 'task' ? '[ ] ' : ''}`
}

export function renumberOrdered(lines: string[], from: number): void {
  const head = lines[from]?.match(ORDERED)
  if (!head) return
  const indent = head[1].length
  let num = Number(head[2])
  for (let i = from + 1; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) return
    const list = line.match(ORDERED) ?? line.match(BULLET)
    if (!list) return
    const depth = list[1].length
    if (depth > indent) continue
    if (depth < indent) return
    const m = line.match(ORDERED)
    if (!m || m[3] !== head[3]) return
    num += 1
    if (Number(m[2]) !== num) lines[i] = line.replace(/^(\s*)\d+/, `$1${num}`)
  }
}

export function editValueOf(unit: Unit, lines: readonly string[]): string {
  if (isList(unit)) return unit.content
  if (unit.type === 'code') return unit.body
  return lines.slice(unit.start, unit.end + 1).join('\n')
}

export function linesFromEdit(unit: Unit, value: string): string[] {
  if (isList(unit)) return [prefixOf(unit) + value.replace(/\n/g, ' ')]
  if (unit.type === 'heading') return [value.replace(/\n/g, ' ')]
  if (unit.type === 'code') return unit.close === null ? [unit.open, ...value.split('\n')] : [unit.open, ...value.split('\n'), unit.close]
  return value.split('\n')
}

export function isMultiline(unit: Unit): boolean {
  return unit.type === 'para' || unit.type === 'quote' || unit.type === 'code'
}
