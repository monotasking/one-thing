import type { BlockCommitResult } from '../blocks/stream/contract'


const SEPARATOR_ISH = /^ {0,3}\|?[-:|\t ]*-[-:|\t ]*$/

const SEPARATOR_CHARS = /^ {0,3}[-:|\t ]*$/

const TABLE_LINE = /^ {0,3}\|/

function cellCount(line: string): number {
  let body = line.trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1)
  let count = 1
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === '\\') { i += 1; continue }
    if (body[i] === '|') count += 1
  }
  return count
}

function pipeCount(line: string): number {
  let n = 0
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\') { i += 1; continue }
    if (line[i] === '|') n += 1
  }
  return n
}

function synthSeparator(columns: number): string {
  return `|${' --- |'.repeat(columns)}`
}

export function commitTable(source: string): BlockCommitResult | undefined {
  if (!source) return undefined

  const starts: number[] = []
  const lines: string[] = []
  let pos = 0
  for (;;) {
    const nl = source.indexOf('\n', pos)
    starts.push(pos)
    lines.push(source.slice(pos, nl === -1 ? source.length : nl))
    if (nl === -1) break
    pos = nl + 1
  }
  const endsWithNewline = source.endsWith('\n')

  const head = lines.findIndex((line, i) => TABLE_LINE.test(line) && !(endsWithNewline && i === lines.length - 1))
  if (head < 0) return undefined
  const header = lines[head]
  if (pipeCount(header) < 2) return undefined
  const columns = cellCount(header)
  if (columns < 1) return undefined

  const nextIndex = head + 1
  const isLastRealLine = (i: number) => i === lines.length - 1 && !endsWithNewline
  const noSecondLine = nextIndex >= lines.length || (endsWithNewline && nextIndex === lines.length - 1)

  if (noSecondLine) {
    const addition = endsWithNewline ? synthSeparator(columns) : `\n${synthSeparator(columns)}`
    return { text: source + addition, insertAt: source.length, insertLen: addition.length }
  }

  const next = lines[nextIndex]

  if (isLastRealLine(nextIndex) && SEPARATOR_CHARS.test(next)) {
    let filled = next.trimEnd()
    const lastPipe = filled.lastIndexOf('|')
    const partial = lastPipe >= 0 ? filled.slice(lastPipe + 1) : filled
    if (!partial.includes('-')) filled = lastPipe >= 0 ? filled.slice(0, lastPipe + 1) : ''
    else filled += ' |'
    if (!filled.includes('|')) filled = '|'
    const have = filled.includes('-') ? cellCount(filled) : 0
    if (have >= columns) return undefined
    filled += ' --- |'.repeat(columns - have)
    return {
      text: source.slice(0, starts[nextIndex]) + filled,
      insertAt: starts[nextIndex],
      insertLen: filled.length - next.length,
    }
  }

  if (SEPARATOR_ISH.test(next) && cellCount(next) !== columns) return undefined

  if (!SEPARATOR_ISH.test(next)) {
    const addition = `${synthSeparator(columns)}\n`
    const at = starts[nextIndex]
    return {
      text: source.slice(0, at) + addition + source.slice(at),
      insertAt: at,
      insertLen: addition.length,
    }
  }

  return undefined
}
