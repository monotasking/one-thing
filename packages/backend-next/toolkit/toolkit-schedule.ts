import { TOUCHES_EVERYTHING } from './toolkit-tool.js'

export interface ToolFootprint {
  readonly readOnly: boolean
  readonly touches: readonly string[]
}

export function footprintsConflict(a: ToolFootprint, b: ToolFootprint): boolean {
  if (a.readOnly && b.readOnly) return false
  if (a.touches.includes(TOUCHES_EVERYTHING) || b.touches.includes(TOUCHES_EVERYTHING)) return true
  return a.touches.some((key) => b.touches.includes(key))
}

export function planExecution(footprints: readonly ToolFootprint[]): readonly (readonly number[])[] {
  return footprints.map((footprint, index) => footprints.slice(0, index).flatMap((earlier, i) => (footprintsConflict(earlier, footprint) ? [i] : [])))
}
