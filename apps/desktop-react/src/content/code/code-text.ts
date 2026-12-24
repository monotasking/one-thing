export const linesOf = (text: string): string[] => text.split('\n')

export const withPlainBreaks = (text: string): string => (text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text)

export const withBreaksOf = (original: string, typed: string): string => (original.includes('\r\n') ? typed.replace(/\n/g, '\r\n') : typed)

export function lineStartsOf(lines: readonly string[]): readonly number[] {
  let at = 0
  return lines.map((line) => {
    const start = at
    at += line.length + 1
    return start
  })
}

export function lineIndexAt(starts: readonly number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (starts[middle] <= offset) low = middle
    else high = middle - 1
  }
  return low
}

const WIDE = /[\u0300-\uffff]/g

export function widestColumns(lines: readonly string[]): number {
  let widest = 0
  for (const line of lines) {
    if (line.length * 2 <= widest) continue
    const extra = (line.match(WIDE)?.length ?? 0) + (line.match(/\t/g)?.length ?? 0)
    widest = Math.max(widest, line.length + extra)
  }
  return widest
}

export const digitsOf = (count: number): number => String(count).length
