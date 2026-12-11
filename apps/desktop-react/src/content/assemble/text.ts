import { TextStream, type TextBlock, type TextFrame } from '../text/text-stream'


const textStream = new TextStream()

export const PREVIEW_CHARS = 240

export function textToFrame(id: string, text: string, live: boolean): TextFrame {
  if (!live) {
    const frame = textStream.frame(id, text, false)
    textStream.forget(id)
    return frame
  }
  return textStream.frame(id, text, true)
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export function textPreview(blocks: readonly TextBlock[], tail: string): string {
  return oneLine((blocks[0]?.text ?? tail).slice(0, PREVIEW_CHARS))
}

export function textLatest(blocks: readonly TextBlock[], tail: string): string {
  if (tail.length >= PREVIEW_CHARS) return oneLine(tail.slice(-PREVIEW_CHARS))
  const last = blocks[blocks.length - 1]?.text ?? ''
  return oneLine(`${last.slice(-(PREVIEW_CHARS - tail.length))}${tail}`)
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    textStream.reset()
  })
}
