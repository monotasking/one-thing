import type { FoldedBranch, FoldedCompaction, FoldedMessage, FoldedSession, FoldedUserMessage, SteeredInto } from './session-fold.js'

export function messagesOnBranch(fold: FoldedSession, branchId: string): FoldedMessage[] {
  return fold.messages.filter(onBranchChain(fold, branchId))
}

export function onBranchChain(fold: FoldedSession, branchId: string): (item: { readonly branchId: string; readonly seq: number }) => boolean {
  const chain: Array<{ id: string; untilSeq: number | null }> = []
  let current: string | null = branchId
  let untilSeq: number | null = null
  while (current !== null) {
    chain.push({ id: current, untilSeq })
    const branch: FoldedBranch | undefined = fold.branches[current]
    if (!branch) break
    untilSeq = branch.fromMessageId === null ? 0 : fold.messages.find((m) => m.id === branch.fromMessageId)?.seq ?? untilSeq
    current = branch.parentBranchId
  }
  return (item) => chain.some((link) => link.id === item.branchId && (link.untilSeq === null || item.seq <= link.untilSeq))
}

export function compactionOn(visible: readonly FoldedMessage[], fold: FoldedSession): FoldedCompaction | null {
  const positions = new Map(visible.map((m, index) => [m.id, index]))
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

export interface PlacedMessage {
  readonly message: FoldedMessage
  readonly at: number
}

export function inRunOrder(messages: readonly FoldedMessage[]): PlacedMessage[] {
  const runs = new Set(messages.flatMap((m) => (m.role === 'assistant' ? [m.id] : [])))
  const waitingFor = new Map(messages.flatMap((m) => (m.role === 'user' && m.queuedFor !== undefined ? [[m.id, m.queuedFor] as const] : [])))
  const answeredElsewhere = new Map<string, string>()
  for (const message of messages) {
    const run = message.role === 'assistant' ? waitingFor.get(message.userMessageId) : undefined
    if (run !== undefined && !runs.has(run)) answeredElsewhere.set(run, message.id)
  }
  const queued = new Map<string, FoldedUserMessage[]>()
  for (const message of messages) {
    if (message.role !== 'user' || message.queuedFor === undefined) continue
    const run = answeredElsewhere.get(message.queuedFor) ?? message.queuedFor
    queued.set(run, [...(queued.get(run) ?? []), message])
  }
  const out: PlacedMessage[] = []
  for (const message of messages) {
    if (message.role === 'user' && message.queuedFor !== undefined) continue
    if (message.role === 'assistant') for (const waited of queued.get(message.id) ?? []) out.push({ message: waited, at: message.seq })
    out.push({ message, at: message.seq })
  }
  return out
}

export type SteeredUserMessage = FoldedUserMessage & { readonly steeredInto: SteeredInto }

export function steeredIntoRuns(messages: readonly FoldedMessage[]): Map<string, SteeredUserMessage[]> {
  const runs = new Set<string>()
  const openers = new Set<string>()
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    runs.add(message.id)
    openers.add(message.userMessageId)
  }
  const inside = new Map<string, SteeredUserMessage[]>()
  for (const message of messages) {
    if (!isSteered(message) || !runs.has(message.steeredInto.runId) || openers.has(message.id)) continue
    inside.set(message.steeredInto.runId, [...(inside.get(message.steeredInto.runId) ?? []), message])
  }
  return inside
}

function isSteered(message: FoldedMessage): message is SteeredUserMessage {
  return message.role === 'user' && message.steeredInto !== undefined
}
