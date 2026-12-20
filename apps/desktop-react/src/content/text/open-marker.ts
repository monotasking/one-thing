import { closeFence, openFence, type OpenFence } from '../markdown/fences'

const OPEN_LINE_MARKER = /(^|\n)[ \t]*(?:`{1,3}[\w-]*|#{1,6}|[-*+]|\d{1,3}[.)])[ \t]*$/
const OPEN_INLINE_MARKER = /(?:\*{1,3}|`|~{1,2})$/
const INLINE_MARK = /\\.|`+|\*{1,3}|~~/g
const WORD_BEFORE = /[^\s\p{P}\p{S}]/u

export function holdOpenMarker(text: string): string {
  const held = text.replace(OPEN_LINE_MARKER, '$1').replace(OPEN_INLINE_MARKER, '')
  return closeOpenMarks(held)
}

function closeOpenMarks(text: string): string {
  const lineStart = text.lastIndexOf('\n') + 1
  const line = text.slice(lineStart)
  if (!/[`*~]/.test(line) || endsInsideFence(text)) return text

  const open: string[] = []
  let code: string | null = null
  for (const match of line.matchAll(INLINE_MARK)) {
    const mark = match[0]
    if (mark[0] === '\\') continue
    if (mark[0] === '`') {
      if (code === null) code = mark
      else if (code === mark) code = null
      continue
    }
    if (code !== null) continue
    const before = line[match.index - 1] ?? ' '
    const after = line[match.index + mark.length] ?? ' '
    if (open.at(-1) === mark && before.trim() !== '') open.pop()
    else if (after.trim() !== '' && (mark !== '*' || !WORD_BEFORE.test(before))) open.push(mark)
  }

  if (code !== null) return text + code + open.reverse().join('')
  return open.length === 0 ? text : text.trimEnd() + open.reverse().join('')
}

function endsInsideFence(text: string): boolean {
  if (!text.includes('```') && !text.includes('~~~')) return false
  let fence: OpenFence | undefined
  for (const line of text.split('\n')) {
    if (fence === undefined) fence = openFence(line)
    else if (closeFence(line, fence)) fence = undefined
  }
  return fence !== undefined
}
