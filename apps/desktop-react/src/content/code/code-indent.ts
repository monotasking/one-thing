export interface TextEdit {
  readonly from: number
  readonly to: number
  readonly insert: string
  readonly selection: readonly [start: number, end: number]
}

const DEFAULT_INDENT = '  '
const FIRST_INDENT = /^(\t| {2,8})\S/m

export function indentOf(text: string): string {
  return FIRST_INDENT.exec(text)?.[1] ?? DEFAULT_INDENT
}

const lineStart = (text: string, at: number): number => text.lastIndexOf('\n', at - 1) + 1

export function indentEdit(text: string, start: number, end: number, indent: string): TextEdit {
  if (!text.slice(start, end).includes('\n')) {
    const caret = start + indent.length
    return { from: start, to: end, insert: indent, selection: [caret, caret] }
  }
  const from = lineStart(text, start)
  const lines = text.slice(from, end).split('\n')
  const insert = lines.map((line, index) => (line === '' && (index > 0 || start === end) ? line : indent + line)).join('\n')
  return { from, to: end, insert, selection: [start + indent.length, from + insert.length] }
}

export function outdentEdit(text: string, start: number, end: number, indent: string): TextEdit | null {
  const from = lineStart(text, start)
  const lineEnd = text.indexOf('\n', end)
  const to = lineEnd < 0 ? text.length : lineEnd
  const lines = text.slice(from, to).split('\n')
  const cut = lines.map((line) => {
    if (line.startsWith(indent)) return indent.length
    return Math.min(indent.length, line.length - line.trimStart().length)
  })
  const removed = cut.reduce((sum, count) => sum + count, 0)
  if (removed === 0) return null
  const insert = lines.map((line, index) => line.slice(cut[index])).join('\n')
  return { from, to, insert, selection: [Math.max(from, start - cut[0]), Math.max(from, end - removed)] }
}

export function newLineEdit(text: string, start: number, end: number): TextEdit {
  const lead = /^[ \t]*/.exec(text.slice(lineStart(text, start), start))?.[0] ?? ''
  const insert = `\n${lead}`
  const caret = start + insert.length
  return { from: start, to: end, insert, selection: [caret, caret] }
}
