import { closeFence, openFence, TEX_BLOCK_CLOSE, TEX_BLOCK_OPEN, type OpenFence } from './fences'

export function normalizeMathDelimiters(text: string): string {
  if (!text.includes('\\')) return text

  let out = ''
  let fence: OpenFence | undefined
  let pos = 0

  while (pos <= text.length) {
    let lineEnd = text.indexOf('\n', pos)
    const atEof = lineEnd === -1
    if (atEof) lineEnd = text.length
    const line = text.slice(pos, lineEnd)

    const stepped = step(line, fence)
    out += stepped.out
    fence = stepped.fence

    if (atEof) break
    out += '\n'
    pos = lineEnd + 1
  }

  return out
}

function step(line: string, fence: OpenFence | undefined): { out: string; fence: OpenFence | undefined } {
  if (fence) {
    if (!closeFence(line, fence)) return { out: line, fence }
    const at = fence.id === 'math' && line.trim() === TEX_BLOCK_CLOSE ? line.indexOf(TEX_BLOCK_CLOSE) : -1
    return { out: at < 0 ? line : swap(line, at), fence: undefined }
  }

  const opened = openFence(line)
  if (opened) {
    const at = opened.marker === TEX_BLOCK_OPEN ? line.indexOf(TEX_BLOCK_OPEN) : -1
    return { out: at < 0 ? line : swap(line, at), fence: opened }
  }

  return { out: normalizeInline(line), fence: undefined }
}

function swap(line: string, at: number): string {
  return `${line.slice(0, at)}$$${line.slice(at + 2)}`
}

function normalizeInline(line: string): string {
  if (!line.includes('\\')) return line

  const spans = codeSpans(line)
  const hits: number[] = []
  let i = 0

  while (i < line.length) {
    const skip = spanEndAt(spans, i)
    if (skip !== undefined) {
      i = skip
      continue
    }
    if (line[i] !== '\\') {
      i += 1
      continue
    }
    const next = line[i + 1]
    if (next === '\\') {
      i += 2
      continue
    }
    if (next === '(' || next === '[') {
      const close = findClose(line, i + 2, next === '(' ? ')' : ']', spans)
      if (close !== undefined) {
        hits.push(i, close)
        i = close + 2
        continue
      }
    }
    i += 2
  }

  if (hits.length === 0) return line
  let out = ''
  let cursor = 0
  for (const at of hits) {
    out += line.slice(cursor, at)
    out += '$$'
    cursor = at + 2
  }
  return out + line.slice(cursor)
}

function findClose(line: string, from: number, want: string, spans: readonly CodeSpan[]): number | undefined {
  let k = from
  while (k < line.length) {
    const skip = spanEndAt(spans, k)
    if (skip !== undefined) {
      k = skip
      continue
    }
    if (line[k] !== '\\') {
      k += 1
      continue
    }
    const next = line[k + 1]
    if (next === '\\') {
      k += 2
      continue
    }
    if (next === want) return k
    k += 2
  }
  return undefined
}

interface CodeSpan {
  readonly start: number
  readonly end: number
}

function codeSpans(line: string): CodeSpan[] {
  if (!line.includes('`')) return []
  const spans: CodeSpan[] = []
  let i = 0
  while (i < line.length) {
    if (line[i] !== '`') {
      i += 1
      continue
    }
    let run = 0
    while (line[i + run] === '`') run += 1

    let k = i + run
    let close = -1
    while (k < line.length) {
      if (line[k] !== '`') {
        k += 1
        continue
      }
      let other = 0
      while (line[k + other] === '`') other += 1
      if (other === run) {
        close = k
        break
      }
      k += other
    }

    if (close < 0) {
      i += run
      continue
    }
    spans.push({ start: i, end: close + run })
    i = close + run
  }
  return spans
}

function spanEndAt(spans: readonly CodeSpan[], i: number): number | undefined {
  for (const span of spans) {
    if (i < span.start) return undefined
    if (i < span.end) return span.end
  }
  return undefined
}
