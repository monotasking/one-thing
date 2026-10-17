import type { Inline } from '@onething/contract/shapes'
import type { TurnBlock } from '@onething/contract/stages'

export function renderSystemReminder(blocks: readonly TurnBlock[]): string {
  const lines = blocks.map((block) => `${block.key}: ${inlineText(block.text)}`)
  return `<system-reminder>\n${lines.join('\n')}\n</system-reminder>`
}

function inlineText(text: Inline): string {
  return typeof text === 'string' ? text : `[blob ${text.ref.hash}]`
}
