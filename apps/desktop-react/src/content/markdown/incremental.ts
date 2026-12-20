import { perfSpan } from '../../services/perf'
import '../blocks'
import { blockCommitPolicies } from '../blocks/registry'
import type { BlockModel } from '../model/blocks'
import { parseMarkdown } from './parse'
import { stableCut } from './stable-cut'
import type { ParsedBlock } from './to-blocks'


export interface MarkdownFrame {
  blocks: BlockModel[]
  offsets: number[]
  ids?: readonly string[]
}

interface Entry {
  text: string
  parsed: ParsedBlock[]
  cut: number
  at: number
}

export const PARSE_INTERVAL_MS = 16

const REF_TAG_OPEN = '<ref'

export const STALE_PARSE_MS = 2000

export class MarkdownStream {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  parse(id: string, text: string, live: boolean): MarkdownFrame {
    return toFrame(this.parseBlocks(id, text, live).parsed, text, live)
  }

  parseBlocks(id: string, text: string, live: boolean): { parsed: readonly ParsedBlock[]; cut: number } {
    const prev = this.entries.get(id)

    if (prev && prev.text === text) return { parsed: prev.parsed, cut: prev.cut }

    const fresh = prev !== undefined && this.now() - prev.at <= STALE_PARSE_MS
    const appended = fresh && text.startsWith(prev.text)
    const keepsHead = fresh && text.startsWith(prev.text.slice(0, prev.cut + 1))

    if (appended && this.now() - prev.at < PARSE_INTERVAL_MS) {
      const spliced = spliceTail(prev.parsed, prev.text, text)
      if (spliced) return { parsed: spliced, cut: prev.cut }
    }

    const parsed = perfSpan('markdown.reparse', () => {
      const base = keepsHead ? this.reparseTail(prev, text) : parseMarkdown(text)
      return live ? applyCommit(base, text) : base
    })
    const cut = stableCut(text)
    this.entries.set(id, { text, parsed, cut, at: this.now() })
    return { parsed, cut }
  }

  forget(id: string): void {
    this.entries.delete(id)
  }

  reset(): void {
    this.entries.clear()
  }

  private reparseTail(prev: Entry, text: string): ParsedBlock[] {
    const cut = prev.cut
    if (cut <= 0) return parseMarkdown(text)

    const head = prev.parsed.filter((entry) => entry.end <= cut)
    if (head.length === 0) return parseMarkdown(text)
    const tail = parseMarkdown(text.slice(cut)).map((entry) => ({
      block: entry.block,
      offset: entry.offset + cut,
      end: entry.end + cut,
    }))
    return [...head, ...tail]
  }
}

function spliceTail(parsed: ParsedBlock[], oldText: string, text: string): ParsedBlock[] | undefined {
  const delta = text.slice(oldText.length)
  if (delta === '') return parsed
  if (delta.includes('\n\n') || delta.includes('```') || delta.includes('~~~')) return undefined
  if (delta.includes('$') || delta.includes('\\')) return undefined
  if (delta.includes(REF_TAG_OPEN)) return undefined

  const last = parsed[parsed.length - 1]
  if (!last || last.end !== oldText.length) return undefined

  const grown = growBlock(last.block, delta)
  if (!grown) return undefined
  return [...parsed.slice(0, -1), { block: grown, offset: last.offset, end: text.length }]
}

function growBlock(block: BlockModel, delta: string): BlockModel | undefined {
  if (block.kind === 'code' && !block.closed) {
    return { ...block, source: block.source + delta }
  }
  if (block.kind === 'paragraph') {
    const last = block.inline[block.inline.length - 1]
    if (!last || last.type !== 'text') return undefined
    if (delta.includes('\n')) return undefined
    return {
      kind: 'paragraph',
      inline: [...block.inline.slice(0, -1), { type: 'text', text: last.text + delta }],
    }
  }
  return undefined
}

function toFrame(parsed: readonly ParsedBlock[], _text: string, _live: boolean): MarkdownFrame {
  const blocks: BlockModel[] = []
  const offsets: number[] = []
  for (const entry of parsed) {
    blocks.push(entry.block)
    offsets.push(entry.offset)
  }
  return { blocks, offsets }
}

function applyCommit(parsed: ParsedBlock[], text: string): ParsedBlock[] {
  const last = parsed[parsed.length - 1]
  if (!last || text.slice(last.end).trim() !== '') return parsed
  const source = text.slice(last.offset)

  for (const { kind, commit } of blockCommitPolicies()) {
    if (last.block.kind === kind) continue
    const result = commit(source)
    if (result === undefined) continue
    const sub = parseMarkdown(result.text)
    if (!sub.some((entry) => entry.block.kind === kind)) continue
    const back = (x: number) =>
      x <= result.insertAt ? x : Math.max(result.insertAt, x - result.insertLen)
    return [
      ...parsed.slice(0, -1),
      ...sub.map((entry, index) => ({
        block: entry.block,
        offset: back(entry.offset) + last.offset,
        end: index === sub.length - 1 ? text.length : back(entry.end) + last.offset,
      })),
    ]
  }
  return parsed
}

export function parseFrame(text: string): MarkdownFrame {
  return toFrame(parseMarkdown(text), text, false)
}

export const markdownStream = new MarkdownStream()
