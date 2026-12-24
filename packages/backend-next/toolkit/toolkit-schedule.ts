import { TOUCHES_EVERYTHING, type ToolTouches } from './toolkit-touches.js'

export function touchesConflict(a: ToolTouches, b: ToolTouches): boolean {
  return overlaps(a.write, [...b.read, ...b.write]) || overlaps(b.write, a.read)
}

function overlaps(written: readonly string[], touched: readonly string[]): boolean {
  if (written.length === 0 || touched.length === 0) return false
  if (written.includes(TOUCHES_EVERYTHING) || touched.includes(TOUCHES_EVERYTHING)) return true
  return written.some((key) => touched.includes(key))
}

export function planExecution(calls: readonly ToolTouches[]): readonly (readonly number[])[] {
  return calls.map((call, index) => calls.slice(0, index).flatMap((earlier, i) => (touchesConflict(earlier, call) ? [i] : [])))
}
