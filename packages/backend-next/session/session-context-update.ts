import type { Inline } from '@onething/contract/shapes'
import type { FoldedUserMessage } from '@onething/contract/session-fold'
import type { TurnBlock } from '@onething/contract/stages'

export interface TurnUpdateDiff {
  readonly set: Readonly<Record<string, string>>
  readonly removed: readonly string[]
}

export function blocksSeenByModel(visibleUsers: readonly FoldedUserMessage[]): Record<string, Inline> {
  const seen: Record<string, Inline> = {}
  for (const message of visibleUsers) {
    if (message.turnContext === null) continue
    for (const key of message.turnContext.removed) delete seen[key]
    Object.assign(seen, message.turnContext.set)
  }
  return seen
}

export function diffTurnBlocks(current: readonly TurnBlock[], seen: Readonly<Record<string, Inline>>): TurnUpdateDiff {
  const set: Record<string, string> = {}
  const currentKeys = new Set<string>()
  for (const block of current) {
    currentKeys.add(block.key)
    const text = typeof block.text === 'string' ? block.text : `[blob ${block.text.ref.hash}]`
    if (seen[block.key] !== text) set[block.key] = text
  }
  const removed = Object.keys(seen).filter((key) => !currentKeys.has(key))
  return { set, removed }
}

export function renderContextUpdate(set: Readonly<Record<string, Inline>>, removed: readonly string[]): string {
  const lines = Object.entries(set).map(([key, text]) => `${key}: ${typeof text === 'string' ? text : `[blob ${text.ref.hash}]`}`)
  for (const key of removed) lines.push(`${key}: (removed)`)
  return lines.length === 0 ? '' : `\n\n<context-update>\n${lines.join('\n')}\n</context-update>`
}
