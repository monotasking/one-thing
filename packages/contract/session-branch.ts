import type { FoldedAssistantMessage, FoldedBranch, FoldedCompaction, FoldedMessage, FoldedPart, FoldedSession, FoldedUserMessage } from './session-fold.js'

export function messagesOnBranch(fold: FoldedSession, branchId: string): FoldedMessage[] {
  return fold.messages.filter(onBranchChain(fold, branchId))
}

export interface BranchLink {
  readonly branchId: string
  readonly untilSeq: number | null
}

export function branchChainOf(fold: FoldedSession, branchId: string): BranchLink[] {
  const chain: BranchLink[] = []
  let current: string | null = branchId
  let untilSeq: number | null = null
  while (current !== null) {
    chain.push({ branchId: current, untilSeq })
    const branch: FoldedBranch | undefined = fold.branches[current]
    if (!branch) break
    untilSeq = branch.fromMessageId === null ? 0 : fold.messages.find((m) => m.id === branch.fromMessageId)?.seq ?? untilSeq
    current = branch.parentBranchId
  }
  return chain
}

export function onChain(chain: readonly BranchLink[]): (item: { readonly branchId: string; readonly seq: number }) => boolean {
  return (item) => chain.some((link) => link.branchId === item.branchId && (link.untilSeq === null || item.seq <= link.untilSeq))
}

export function onBranchChain(fold: FoldedSession, branchId: string): (item: { readonly branchId: string; readonly seq: number }) => boolean {
  return onChain(branchChainOf(fold, branchId))
}

export interface TimelineUser {
  readonly kind: 'user'
  readonly message: FoldedUserMessage
  readonly at: number
}

export interface TimelineStep {
  readonly kind: 'step'
  readonly message: FoldedAssistantMessage
  readonly requestIndex: number | null
  readonly parts: readonly FoldedPart[]
  readonly at: number
}

export type TimelineEntry = TimelineUser | TimelineStep

export function branchTimeline(fold: FoldedSession, branchId: string): TimelineEntry[] {
  return timelineOn(fold, branchId, false)
}

export interface NumberedEntry {
  readonly number: number
  readonly entry: TimelineEntry
  readonly deleted: boolean
}

export function numberedTimeline(fold: FoldedSession, branchId: string): NumberedEntry[] {
  return timelineOn(fold, branchId, true).map((entry, index) => ({ number: index + 1, entry, deleted: entry.message.deleted === true }))
}

export function entryKey(entry: TimelineEntry): string {
  return entry.kind === 'user' ? entry.message.id : `${entry.message.id}:${entry.requestIndex ?? 0}`
}

function timelineOn(fold: FoldedSession, branchId: string, withDeleted: boolean): TimelineEntry[] {
  const own = timelineOf(fold.messages.filter((m) => m.branchId === branchId && (withDeleted || !m.deleted)))
  const branch = fold.branches[branchId]
  if (branch === undefined || branch.parentBranchId === null) return own
  return [...throughFork(timelineOn(fold, branch.parentBranchId, withDeleted), fold, branch.fromMessageId), ...own]
}

export function throughIndex(timeline: readonly TimelineEntry[], messageId: string): number {
  for (let i = timeline.length - 1; i >= 0; i--) if (timeline[i].message.id === messageId) return i
  return -1
}

export function compactionOn(timeline: readonly TimelineEntry[], fold: FoldedSession): FoldedCompaction | null {
  const positions = new Map(timeline.map((entry, index) => [entry.message.id, index]))
  let furthest: FoldedCompaction | null = null
  let furthestAt = -1
  for (const compaction of fold.compactions) {
    const at = positions.get(compaction.throughMessageId)
    if (at === undefined || at < furthestAt) continue
    furthest = compaction
    furthestAt = at
  }
  return furthest
}

export function messagesOutsideRuns(timeline: readonly TimelineEntry[]): ReadonlySet<string> {
  const insideRuns = new Set<string>()
  let lastRunId: string | null = null
  let since: string[] = []
  for (const entry of timeline) {
    if (entry.kind === 'user') {
      since.push(entry.message.id)
      continue
    }
    if (entry.message.id === lastRunId) for (const id of since) insideRuns.add(id)
    lastRunId = entry.message.id
    since = []
  }
  return new Set(timeline.map((entry) => entry.message.id).filter((id) => !insideRuns.has(id)))
}

function throughFork(parent: readonly TimelineEntry[], fold: FoldedSession, fromMessageId: string | null): readonly TimelineEntry[] {
  if (fromMessageId === null) return []
  const at = throughIndex(parent, fromMessageId)
  if (at >= 0) return parent.slice(0, at + 1)
  const fork = fold.messages.find((m) => m.id === fromMessageId)
  return fork === undefined ? parent : parent.filter((entry) => entry.message.seq <= fork.seq)
}

interface Placed {
  readonly entry: TimelineEntry
  readonly after: number
  readonly rank: number
}

function timelineOf(messages: readonly FoldedMessage[]): TimelineEntry[] {
  const queued = new Map<string, FoldedUserMessage[]>()
  const placed: Placed[] = []
  for (const message of messages) {
    if (message.role === 'assistant') placed.push(...stepsOf(message))
    else if (message.queuedFor === undefined) placed.push({ entry: { kind: 'user', message, at: message.seq }, after: message.seq, rank: 0 })
    else queued.set(message.queuedFor, [...(queued.get(message.queuedFor) ?? []), message])
  }
  placed.sort((a, b) => a.after - b.after || a.rank - b.rank)
  const out: TimelineEntry[] = []
  const opened = new Set<string>()
  for (const { entry } of placed) {
    if (entry.kind === 'step' && !opened.has(entry.message.id)) {
      opened.add(entry.message.id)
      for (const waiting of queued.get(entry.message.id) ?? []) out.push({ kind: 'user', message: waiting, at: entry.message.seq })
    }
    out.push(entry)
  }
  return out
}

function stepsOf(run: FoldedAssistantMessage): Placed[] {
  const partsByRequest = new Map<number, FoldedPart[]>()
  for (const part of run.parts) partsByRequest.set(part.requestIndex, [...(partsByRequest.get(part.requestIndex) ?? []), part])
  const count = Math.max(run.requests, run.readThrough.length, ...[...partsByRequest.keys()].map((index) => index + 1))
  if (count === 0) return [{ entry: { kind: 'step', message: run, requestIndex: null, parts: [], at: run.seq }, after: run.seq, rank: 1 }]
  const steps: Placed[] = []
  let after = run.seq
  for (let requestIndex = 0; requestIndex < count; requestIndex++) {
    after = run.readThrough[requestIndex] ?? after
    steps.push({ entry: { kind: 'step', message: run, requestIndex, parts: partsByRequest.get(requestIndex) ?? [], at: run.seq }, after, rank: 1 })
  }
  return steps
}
