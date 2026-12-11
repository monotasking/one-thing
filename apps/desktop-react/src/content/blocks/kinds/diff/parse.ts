import type { BlockModel, DiffHunk, DiffLine } from '../../../model/blocks'


export type ParsedDiff = Omit<Extract<BlockModel, { kind: 'diff' }>, 'kind'>

const HUNK_HEADER = /^@@+\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/

export function parseUnifiedDiff(text: string): ParsedDiff | undefined {
  if (!text.trim()) return undefined

  const lines = splitDiffLines(text)
  const hunks: DiffHunk[] = []
  let current: DiffHunk | undefined
  let file: string | undefined
  let sawHunkHeader = false
  let add = 0
  let del = 0

  const openHunk = (init: Omit<DiffHunk, 'lines'>): DiffHunk => {
    const hunk: DiffHunk = { ...init, lines: [] }
    hunks.push(hunk)
    current = hunk
    return hunk
  }
  const pushLine = (line: DiffLine) => {
    ;(current ?? openHunk({})).lines.push(line)
  }

  for (const raw of lines) {
    const header = HUNK_HEADER.exec(raw)
    if (header) {
      sawHunkHeader = true
      openHunk({ header: raw, oldStart: Number(header[1]), newStart: Number(header[2]) })
      continue
    }

    if (current === undefined) {
      const consumed = readFileHeader(raw)
      if (consumed) {
        file = consumed.file ?? file
        continue
      }
    }

    const first = raw.charAt(0)
    if (first === '+') {
      add += 1
      pushLine({ kind: 'add', text: raw.slice(1) })
    } else if (first === '-') {
      del += 1
      pushLine({ kind: 'del', text: raw.slice(1) })
    } else if (first === ' ') {
      pushLine({ kind: 'ctx', text: raw.slice(1) })
    } else {
      pushLine({ kind: 'ctx', text: raw })
    }
  }

  if (hunks.length === 0) return undefined
  if (!sawHunkHeader && add + del === 0) return undefined

  return { ...(file ? { file } : {}), source: text, hunks, stat: { add, del } }
}

function splitDiffLines(text: string): string[] {
  const lines = text.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

function readFileHeader(raw: string): { file?: string } | undefined {
  const git = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw)
  if (git) return { file: git[2] }

  const minus = /^--- (?:a\/)?(.*)$/.exec(raw)
  if (minus) return headerPath(minus[1])

  const plus = /^\+\+\+ (?:b\/)?(.*)$/.exec(raw)
  if (plus) return headerPath(plus[1])

  if (/^(index [0-9a-f]+\.\.|old mode |new mode |deleted file mode |new file mode |similarity index |rename (from|to) |copy (from|to) |Binary files )/.test(raw)) {
    return {}
  }
  return undefined
}

function headerPath(rest: string): { file?: string } {
  const path = rest.replace(/\t.*$/, '').trim()
  return !path || path === '/dev/null' ? {} : { file: path }
}
