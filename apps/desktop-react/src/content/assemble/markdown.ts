import { splitIncompleteRefTail } from '@shared/references/ref-tag'
import { BLOCK_STREAM } from '../blocks/stream/flag'
import { MarkdownBlockStream, parseBlockFrame } from '../markdown/block-stream'
import { markdownStream, parseFrame, type MarkdownFrame } from '../markdown/incremental'


const blockStream = new MarkdownBlockStream()

export function markdownToFrame(messageId: string, text: string, live: boolean): MarkdownFrame {
  const body = live ? splitIncompleteRefTail(text).head : text

  if (!BLOCK_STREAM) {
    if (!live) {
      markdownStream.forget(messageId)
      return parseFrame(body)
    }
    return markdownStream.parse(messageId, body, true)
  }

  if (!live) {
    blockStream.forget(messageId)
    return parseBlockFrame(body)
  }
  return blockStream.frame(messageId, body, true)
}

export function forgetMarkdownFrame(messageId: string): void {
  markdownStream.forget(messageId)
  blockStream.forget(messageId)
}

export type { MarkdownFrame }

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    blockStream.reset()
    markdownStream.reset()
  })
}
