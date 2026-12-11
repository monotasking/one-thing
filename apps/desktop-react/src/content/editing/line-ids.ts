export interface LineIdentity {
  readonly lines: readonly string[]
  readonly ids: readonly string[]
}

let counter = 0

function fresh(): string {
  counter += 1
  return `l${counter.toString(36)}`
}

export function initialLineIds(lines: readonly string[]): LineIdentity {
  return { lines, ids: lines.map(fresh) }
}

export function nextLineIds(previous: LineIdentity, lines: readonly string[]): LineIdentity {
  if (previous.lines === lines) return previous
  const before = previous.lines
  const ids = previous.ids
  let head = 0
  const limit = Math.min(before.length, lines.length)
  while (head < limit && before[head] === lines[head]) head++
  let tail = 0
  while (tail < limit - head && before[before.length - 1 - tail] === lines[lines.length - 1 - tail]) tail++
  const oldMiddle = before.length - head - tail
  const newMiddle = lines.length - head - tail
  const next: string[] = ids.slice(0, head)
  for (let i = 0; i < newMiddle; i++) next.push(i < oldMiddle ? ids[head + i] : fresh())
  for (let i = tail; i > 0; i--) next.push(ids[ids.length - i])
  return { lines, ids: next }
}
