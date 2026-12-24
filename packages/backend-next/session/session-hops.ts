import type { FoldedSession, FoldedUserMessage } from '@onething/contract/session-fold'

export const HOP_LIMIT = 10

export interface Standing {
  readonly hops: number
  readonly since: number
}

const NOTHING_SAID: Standing = { hops: 0, since: 0 }

export function standingOf(fold: FoldedSession, branchId: string): Standing {
  const latest = latestFromOutside(fold, branchId)
  return latest === null ? NOTHING_SAID : standingFrom(latest)
}

export function standingFrom(message: FoldedUserMessage): Standing {
  return { hops: message.hops ?? 0, since: message.time }
}

export function hopsInto(sender: Standing, target: Standing): number {
  const personSpokeSince = target.hops === 0 && target.since > sender.since
  return personSpokeSince ? 1 : sender.hops + 1
}

export function branchOfRun(fold: FoldedSession, runId: string): string | null {
  return fold.messages.find((message) => message.role === 'assistant' && message.id === runId)?.branchId ?? null
}

export function heldMessageOf(fold: FoldedSession, branchId: string): FoldedUserMessage | null {
  const latest = latestFromOutside(fold, branchId)
  return latest?.held === true ? latest : null
}

function latestFromOutside(fold: FoldedSession, branchId: string): FoldedUserMessage | null {
  const started = new Set(fold.messages.flatMap((message) => (message.role === 'assistant' ? [message.id] : [])))
  return fold.messages.filter((message): message is FoldedUserMessage => message.role === 'user' && message.branchId === branchId && !message.deleted
    && message.source !== 'task' && (message.queuedFor === undefined || started.has(message.queuedFor))).at(-1) ?? null
}
