import { closeFence, openFence, type OpenFence } from './fences'


const CONTINUABLE_OPENER = /^(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|>|\||<|\[)/


export function stableCut(text: string): number {
  let cut = 0
  let sawContinuableAnywhere = false
  let fence: OpenFence | undefined
  let pendingBlank = false
  let pos = 0

  while (pos <= text.length) {
    let lineEnd = text.indexOf('\n', pos)
    const atEof = lineEnd === -1
    if (atEof) lineEnd = text.length
    const line = text.slice(pos, lineEnd)

    const opened = fence ? undefined : openFence(line)
    if (fence) {
      if (closeFence(line, fence)) fence = undefined
      pendingBlank = false
    } else if (opened) {
      fence = opened
      pendingBlank = false
    } else if (line.trim() === '') {
      pendingBlank = true
    } else {
      if (CONTINUABLE_OPENER.test(line) || /^[ \t]/.test(line)) {
        if (CONTINUABLE_OPENER.test(line)) sawContinuableAnywhere = true
      } else if (pendingBlank && !sawContinuableAnywhere) {
        cut = pos
      }
      pendingBlank = false
    }

    if (atEof) break
    pos = lineEnd + 1
  }

  return cut
}
