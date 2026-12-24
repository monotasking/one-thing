import type { CodeLine } from './CodeLines'


export interface LineDiffResult {
  readonly lines: CodeLine[]
  readonly blocks: number[]
}

const MAX_EDIT_DISTANCE = 2500

const MAX_STEPS = 8_000_000

export function lineDiff(oldLines: readonly string[], newLines: readonly string[]): LineDiffResult {
  const lines: CodeLine[] = []
  let oldNo = 1
  let newNo = 1
  const ctx = (text: string) => {
    lines.push({ text, oldNo: oldNo++, newNo: newNo++ })
  }
  const del = (text: string) => {
    lines.push({ text, oldNo: oldNo++, mark: 'del' })
  }
  const add = (text: string) => {
    lines.push({ text, newNo: newNo++, mark: 'add' })
  }

  let head = 0
  const maxHead = Math.min(oldLines.length, newLines.length)
  while (head < maxHead && oldLines[head] === newLines[head]) head += 1
  let tail = 0
  while (
    tail < maxHead - head
    && oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]
  ) {
    tail += 1
  }

  for (let i = 0; i < head; i += 1) ctx(oldLines[i])

  const midOld = oldLines.slice(head, oldLines.length - tail)
  const midNew = newLines.slice(head, newLines.length - tail)

  const script = diffMiddle(midOld, midNew)
  for (const step of script) {
    if (step.kind === 'ctx') ctx(midOld[step.oldAt])
    else if (step.kind === 'del') del(midOld[step.oldAt])
    else add(midNew[step.newAt])
  }

  for (let i = oldLines.length - tail; i < oldLines.length; i += 1) ctx(oldLines[i])

  return { lines, blocks: blocksOf(lines) }
}

export interface LineChange {
  readonly oldAt: number
  readonly oldCount: number
  readonly newAt: number
  readonly newCount: number
}

export function lineChanges(oldLines: readonly string[], newLines: readonly string[]): LineChange[] {
  const { head, midOld, midNew } = withoutCommonEnds(oldLines, newLines)
  const changes: { oldAt: number; oldCount: number; newAt: number; newCount: number }[] = []
  let oldAt = head
  let newAt = head
  let open: (typeof changes)[number] | null = null
  for (const step of diffMiddle(midOld, midNew)) {
    if (step.kind === 'ctx') {
      open = null
      oldAt += 1
      newAt += 1
      continue
    }
    if (open === null) {
      open = { oldAt, oldCount: 0, newAt, newCount: 0 }
      changes.push(open)
    }
    if (step.kind === 'del') {
      open.oldCount += 1
      oldAt += 1
    } else {
      open.newCount += 1
      newAt += 1
    }
  }
  return changes
}

function withoutCommonEnds(oldLines: readonly string[], newLines: readonly string[]) {
  const shared = Math.min(oldLines.length, newLines.length)
  let head = 0
  while (head < shared && oldLines[head] === newLines[head]) head += 1
  let tail = 0
  while (tail < shared - head && oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]) tail += 1
  return { head, tail, midOld: oldLines.slice(head, oldLines.length - tail), midNew: newLines.slice(head, newLines.length - tail) }
}

type Step =
  | { kind: 'ctx'; oldAt: number }
  | { kind: 'del'; oldAt: number }
  | { kind: 'add'; newAt: number }

function diffMiddle(a: readonly string[], b: readonly string[]): Step[] {
  if (a.length === 0 && b.length === 0) return []
  if (a.length === 0) return b.map((_, newAt) => ({ kind: 'add', newAt }) as Step)
  if (b.length === 0) return a.map((_, oldAt) => ({ kind: 'del', oldAt }) as Step)

  const ids = internLines(a, b)
  const script = myers(ids.a, ids.b)
  if (script) return script
  return [
    ...a.map((_, oldAt) => ({ kind: 'del', oldAt }) as Step),
    ...b.map((_, newAt) => ({ kind: 'add', newAt }) as Step),
  ]
}

function internLines(a: readonly string[], b: readonly string[]): { a: Int32Array; b: Int32Array } {
  const table = new Map<string, number>()
  const idOf = (text: string) => {
    const seen = table.get(text)
    if (seen !== undefined) return seen
    const id = table.size
    table.set(text, id)
    return id
  }
  const ia = new Int32Array(a.length)
  const ib = new Int32Array(b.length)
  for (let i = 0; i < a.length; i += 1) ia[i] = idOf(a[i])
  for (let i = 0; i < b.length; i += 1) ib[i] = idOf(b[i])
  return { a: ia, b: ib }
}

function myers(a: Int32Array, b: Int32Array): Step[] | undefined {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, MAX_EDIT_DISTANCE)
  const offset = max
  const v = new Int32Array(2 * max + 2)
  const trace: Int32Array[] = []
  let steps = 0

  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice(0, 2 * max + 2))
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[k - 1 + offset] < v[k + 1 + offset])
      let x = down ? v[k + 1 + offset] : v[k - 1 + offset] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
        steps += 1
        if (steps > MAX_STEPS) return undefined
      }
      v[k + offset] = x
      if (x >= n && y >= m) return backtrack(trace, a, b, d, offset)
    }
    steps += d + 1
    if (steps > MAX_STEPS) return undefined
  }
  return undefined
}

function backtrack(
  trace: Int32Array[],
  a: Int32Array,
  b: Int32Array,
  d: number,
  offset: number,
): Step[] {
  const out: Step[] = []
  let x = a.length
  let y = b.length
  for (let round = d; round > 0; round -= 1) {
    const v = trace[round]
    const k = x - y
    const down = k === -round || (k !== round && v[k - 1 + offset] < v[k + 1 + offset])
    const prevK = down ? k + 1 : k - 1
    const prevX = v[prevK + offset]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      x -= 1
      y -= 1
      out.push({ kind: 'ctx', oldAt: x })
    }
    if (down) {
      y -= 1
      out.push({ kind: 'add', newAt: y })
    } else {
      x -= 1
      out.push({ kind: 'del', oldAt: x })
    }
  }
  while (x > 0 && y > 0) {
    x -= 1
    y -= 1
    out.push({ kind: 'ctx', oldAt: x })
  }
  return out.reverse()
}

export function blocksOf(lines: readonly CodeLine[]): number[] {
  const blocks: number[] = []
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].mark && (i === 0 || !lines[i - 1].mark)) blocks.push(i)
  }
  return blocks
}
