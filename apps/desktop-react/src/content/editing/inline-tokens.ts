import type { Nodes } from 'mdast'
import { parseMarkdownTree } from '../markdown/parse'
import { isList, type Unit } from './units'


export type GroupKind = 'strong' | 'emphasis' | 'delete' | 'code' | 'link' | 'prefix' | 'escape'

export interface InlineFlags {
  readonly strong?: boolean
  readonly emphasis?: boolean
  readonly delete?: boolean
  readonly code?: boolean
  readonly link?: boolean
}

export interface Token {
  readonly kind: 'text' | 'mark' | 'url'
  readonly from: number
  readonly to: number
  readonly flags: InlineFlags
  readonly groups: readonly number[]
}

export interface Group {
  readonly id: number
  readonly kind: GroupKind
  readonly start: number
  readonly end: number
}

export interface Analysis {
  readonly source: string
  readonly tokens: readonly Token[]
  readonly groups: readonly Group[]
}

class Builder {
  readonly tokens: Token[] = []
  readonly groups: Group[] = []

  constructor(readonly source: string, readonly base: number) {}

  group(kind: GroupKind, start: number, end: number): number {
    const id = this.groups.length
    this.groups.push({ id, kind, start: this.base + start, end: this.base + end })
    return id
  }

  push(kind: Token['kind'], from: number, to: number, flags: InlineFlags, groups: readonly number[]): void {
    if (to <= from) return
    const last = this.tokens[this.tokens.length - 1]
    if (last && kind === 'text' && last.kind === 'text' && last.to === this.base + from
      && sameFlags(last.flags, flags) && sameGroups(last.groups, groups)) {
      this.tokens[this.tokens.length - 1] = { ...last, to: this.base + to }
      return
    }
    this.tokens.push({ kind, from: this.base + from, to: this.base + to, flags, groups })
  }

  text(from: number, to: number, value: string, flags: InlineFlags, groups: readonly number[]): void {
    const slice = this.source.slice(from, to)
    if (slice === value) { this.push('text', from, to, flags, groups); return }
    let i = 0
    let j = 0
    while (i < slice.length) {
      if (j < value.length && slice[i] === value[j]) {
        this.push('text', from + i, from + i + 1, flags, groups)
        i++
        j++
      } else if (slice[i] === '\\' && i + 1 < slice.length && slice[i + 1] === value[j]) {
        const escape = this.group('escape', from + i, from + i + 2)
        this.push('mark', from + i, from + i + 1, flags, [...groups, escape])
        i++
      } else {
        this.push('text', from + i, to, flags, groups)
        return
      }
    }
  }
}

function sameFlags(a: InlineFlags, b: InlineFlags): boolean {
  return !!a.strong === !!b.strong && !!a.emphasis === !!b.emphasis && !!a.delete === !!b.delete
    && !!a.code === !!b.code && !!a.link === !!b.link
}

function sameGroups(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}

function span(node: Nodes): [number, number] | null {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  return start === undefined || end === undefined ? null : [start, end]
}

function childrenOf(node: Nodes): Nodes[] {
  return 'children' in node && Array.isArray(node.children) ? (node.children as Nodes[]) : []
}

function lay(b: Builder, nodes: readonly Nodes[], from: number, to: number, flags: InlineFlags, groups: readonly number[]): void {
  let cursor = from
  for (const node of nodes) {
    const range = span(node)
    if (!range) continue
    const [start, end] = range
    if (start < cursor) continue
    b.push('text', cursor, start, flags, groups)
    visit(b, node, start, end, flags, groups)
    cursor = end
  }
  b.push('text', cursor, to, flags, groups)
}

function visit(b: Builder, node: Nodes, start: number, end: number, flags: InlineFlags, groups: readonly number[]): void {
  const kids = childrenOf(node)
  switch (node.type) {
    case 'text':
      b.text(start, end, node.value, flags, groups)
      return
    case 'strong':
    case 'emphasis':
    case 'delete': {
      const first = kids.length ? span(kids[0]) : null
      const last = kids.length ? span(kids[kids.length - 1]) : null
      if (!first || !last) { b.push('text', start, end, flags, groups); return }
      const id = b.group(node.type, start, end)
      const inner = [...groups, id]
      b.push('mark', start, first[0], flags, inner)
      lay(b, kids, first[0], last[1], { ...flags, [node.type]: true }, inner)
      b.push('mark', last[1], end, flags, inner)
      return
    }
    case 'inlineCode': {
      const slice = b.source.slice(start, end)
      const run = slice.match(/^`+/)?.[0].length ?? 1
      const id = b.group('code', start, end)
      const inner = [...groups, id]
      b.push('mark', start, start + run, { ...flags, code: true }, inner)
      b.push('text', start + run, end - run, { ...flags, code: true }, inner)
      b.push('mark', end - run, end, { ...flags, code: true }, inner)
      return
    }
    case 'link': {
      const first = kids.length ? span(kids[0]) : null
      const last = kids.length ? span(kids[kids.length - 1]) : null
      if (!first || !last) { b.push('text', start, end, flags, groups); return }
      if (first[0] === start && last[1] === end) {
        lay(b, kids, start, end, { ...flags, link: true }, groups)
        return
      }
      const id = b.group('link', start, end)
      const inner = [...groups, id]
      b.push('mark', start, first[0], flags, inner)
      lay(b, kids, first[0], last[1], { ...flags, link: true }, inner)
      const tail = b.source.slice(last[1], end)
      if (tail.startsWith('](') && tail.endsWith(')')) {
        b.push('mark', last[1], last[1] + 2, flags, inner)
        b.push('url', last[1] + 2, end - 1, flags, inner)
        b.push('mark', end - 1, end, flags, inner)
      } else {
        b.push('mark', last[1], end, flags, inner)
      }
      return
    }
    default:
      if (kids.length) lay(b, kids, start, end, flags, groups)
      else b.push('text', start, end, flags, groups)
  }
}

function analyzeInline(b: Builder, text: string): void {
  const tree = parseMarkdownTree(text)
  lay(b, tree.children as Nodes[], 0, text.length, {}, [])
}

const LINE_PREFIX: Partial<Record<Unit['type'], RegExp>> = { heading: /^#{1,6}\s+/, quote: /^>\s?/ }

export function analyzeUnit(unit: Unit, value: string): Analysis {
  if (unit.type === 'code') {
    return { source: value, tokens: value ? [{ kind: 'text', from: 0, to: value.length, flags: { code: true }, groups: [] }] : [], groups: [] }
  }
  if (isList(unit) || unit.type === 'para') {
    const b = new Builder(value, 0)
    analyzeInline(b, value)
    return { source: value, tokens: b.tokens, groups: b.groups }
  }
  const tokens: Token[] = []
  const groups: Group[] = []
  const prefix = LINE_PREFIX[unit.type]
  let offset = 0
  value.split('\n').forEach((line, index) => {
    if (index > 0) tokens.push({ kind: 'text', from: offset - 1, to: offset, flags: {}, groups: [] })
    const head = prefix ? line.match(prefix)?.[0] ?? '' : ''
    if (head) {
      const id = groups.length
      groups.push({ id, kind: 'prefix', start: offset, end: offset + head.length })
      tokens.push({ kind: 'mark', from: offset, to: offset + head.length, flags: {}, groups: [id] })
    }
    const rest = line.slice(head.length)
    const b = new Builder(rest, offset + head.length)
    analyzeInline(b, rest)
    const shift = groups.length
    for (const g of b.groups) groups.push({ ...g, id: g.id + shift })
    for (const t of b.tokens) tokens.push({ ...t, groups: t.groups.map(id => id + shift) })
    offset += line.length + 1
  })
  return { source: value, tokens, groups }
}
