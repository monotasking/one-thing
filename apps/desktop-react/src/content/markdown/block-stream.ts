import { perfCount } from '../../services/perf'
import type { BlockEvent, BlockId } from '../blocks/stream/events'
import { BlockStreamMachine, type BlockNode } from '../blocks/stream/machine'
import type { BlockModel } from '../model/blocks'
import { MarkdownStream } from './incremental'
import { parseMarkdown } from './parse'
import type { ParsedBlock } from './to-blocks'


export interface BlockStreamFrame {
  blocks: BlockModel[]
  ids: BlockId[]
  offsets: number[]
}

interface Rec {
  id: BlockId
  kind: string
  offset: number
  end: number
  model: BlockModel
  closed: boolean
}

interface Lane {
  machine: BlockStreamMachine
  recs: Rec[]
  telemetry: { violations: number; revivals: number }
}

export class MarkdownBlockStream {
  private readonly md: MarkdownStream
  private readonly lanes = new Map<string, Lane>()

  constructor(now: () => number = () => Date.now()) {
    this.md = new MarkdownStream(now)
  }

  frame(id: string, text: string, live: boolean): BlockStreamFrame {
    const lane = this.lane(id)
    const { parsed, cut } = this.md.parseBlocks(id, text, live)
    const events = reconcile(lane.recs, parsed, text, live ? cut : text.length, live)
    lane.machine.applyAll(events)
    const seen = lane.telemetry
    const now = { violations: lane.machine.violations, revivals: lane.machine.revivals }
    if (now.violations > seen.violations) {
      perfCount('stream.block.violation', { lane: id, total: now.violations })
    }
    if (now.revivals > seen.revivals) {
      perfCount('stream.block.revival', { lane: id, total: now.revivals })
    }
    lane.telemetry = now
    return project(lane.machine.snapshot())
  }

  structuralOps(id: string): number {
    return this.lanes.get(id)?.machine.lastStructuralOps ?? 0
  }

  telemetry(id: string): { violations: number; revivals: number } {
    const machine = this.lanes.get(id)?.machine
    return { violations: machine?.violations ?? 0, revivals: machine?.revivals ?? 0 }
  }

  forget(id: string): void {
    this.lanes.delete(id)
    this.md.forget(id)
  }

  reset(): void {
    this.lanes.clear()
    this.md.reset()
  }

  private lane(id: string): Lane {
    let lane = this.lanes.get(id)
    if (!lane) {
      lane = { machine: new BlockStreamMachine(), recs: [], telemetry: { violations: 0, revivals: 0 } }
      this.lanes.set(id, lane)
    }
    return lane
  }
}

function originId(entry: ParsedBlock): BlockId {
  return `${entry.offset}:${entry.block.kind}`
}

function originOffset(id: BlockId): number {
  return Number.parseInt(id, 10)
}

export function parseBlockFrame(text: string): BlockStreamFrame {
  const parsed = parseMarkdown(text)
  return {
    blocks: parsed.map((entry) => entry.block),
    ids: parsed.map(originId),
    offsets: parsed.map((entry) => entry.offset),
  }
}

function reconcile(
  recs: Rec[],
  parsed: readonly ParsedBlock[],
  text: string,
  cut: number,
  live: boolean,
): BlockEvent[] {
  const events: BlockEvent[] = []
  const tailIndex = live && !text.endsWith('\n') ? parsed.length - 1 : -1

  let i = 0
  for (; i < parsed.length && i < recs.length; i += 1) {
    const rec = recs[i]
    const entry = parsed[i]
    if (rec.id !== originId(entry)) break
    rec.end = entry.end
    if (rec.model === entry.block || sameModel(rec.model, entry.block)) continue
    rec.model = entry.block
    events.push(
      i === tailIndex
        ? { op: 'tail', id: rec.id, model: entry.block }
        : { op: 'append', id: rec.id, model: entry.block },
    )
  }

  for (let k = recs.length - 1; k >= i; k -= 1) {
    events.push({ op: 'retract', id: recs[k].id })
  }
  recs.length = i

  for (let k = i; k < parsed.length; k += 1) {
    const entry = parsed[k]
    const rec: Rec = {
      id: originId(entry),
      kind: entry.block.kind,
      offset: entry.offset,
      end: entry.end,
      model: entry.block,
      closed: false,
    }
    recs.push(rec)
    events.push({ op: 'open', id: rec.id, kind: rec.kind, model: rec.model })
  }

  for (const rec of recs) {
    if (!rec.closed && rec.end <= cut) {
      rec.closed = true
      events.push({ op: 'close', id: rec.id })
    }
  }

  return events
}

function project(nodes: readonly BlockNode[]): BlockStreamFrame {
  const blocks: BlockModel[] = []
  const ids: BlockId[] = []
  const offsets: number[] = []
  for (const node of nodes) {
    if (!node.model) continue
    blocks.push(node.model)
    ids.push(node.id)
    offsets.push(originOffset(node.id))
  }
  return { blocks, ids, offsets }
}

function sameModel(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) if (!sameModel(a[i], b[i])) return false
    return true
  }
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  for (const key of ka) {
    if (!(key in (b as object))) return false
    if (!sameModel((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false
  }
  return true
}
