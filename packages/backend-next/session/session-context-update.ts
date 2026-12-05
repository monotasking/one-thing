import type { Inline } from '@onething/contract/shapes'
import type { TurnBlock } from '@onething/contract/stages'

export const REMOVED_BLOCK_TEXT = '(removed)'

export function changedBlocks(previous: readonly TurnBlock[] | null, current: readonly TurnBlock[]): TurnBlock[] {
  if (previous === null) return [...current]
  const before = new Map(previous.map((block) => [block.key, inlineText(block.text)]))
  const keys = new Set(current.map((block) => block.key))
  return [
    ...current.filter((block) => before.get(block.key) !== inlineText(block.text)),
    ...previous.filter((block) => !keys.has(block.key)).map((block) => ({ key: block.key, text: REMOVED_BLOCK_TEXT })),
  ]
}

export function renderSystemReminder(blocks: readonly TurnBlock[]): string {
  const lines = blocks.map((block) => `${block.key}: ${inlineText(block.text)}`)
  return `<system-reminder>\n${lines.join('\n')}\n</system-reminder>`
}

function inlineText(text: Inline): string {
  return typeof text === 'string' ? text : `[blob ${text.ref.hash}]`
}
