import type { Analysis, Group } from './inline-tokens'

export type RevealMode = 'element' | 'block' | 'none'

export const REVEAL_MODES: readonly RevealMode[] = ['element', 'block', 'none']

export interface RevealPolicy {
  revealed(analysis: Analysis, lo: number, hi: number): ReadonlySet<number>
}

const NONE: ReadonlySet<number> = new Set()

export const REVEAL_POLICIES: Readonly<Record<RevealMode, RevealPolicy>> = {
  element: {
    revealed: (analysis, lo, hi) => new Set(analysis.groups.filter(g => g.start <= hi && g.end >= lo).map(g => g.id)),
  },
  block: { revealed: analysis => new Set(analysis.groups.map(g => g.id)) },
  none: { revealed: () => NONE },
}

export function insideGroups(analysis: Analysis, pos: number): Group[] {
  return analysis.groups
    .filter(g => g.kind !== 'prefix' && g.kind !== 'escape' && g.start < pos && pos < g.end)
    .sort((x, y) => (x.end - x.start) - (y.end - y.start))
}

export function viewToSource(vis: readonly number[], length: number, viewOffset: number, bias: 'low' | 'high'): number {
  const lo = viewOffset <= 0 ? 0 : vis[viewOffset - 1] + 1
  const hi = viewOffset >= vis.length ? length : vis[viewOffset]
  return lo >= hi ? lo : bias === 'high' ? hi : lo
}

export function sourceToView(vis: readonly number[], source: number): number {
  let lo = 0
  let hi = vis.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (vis[mid] < source) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function canonicalPosition(analysis: Analysis, vis: readonly number[], length: number, viewOffset: number): number {
  let pos = viewOffset <= 0 ? 0 : vis[viewOffset - 1] + 1
  for (let moved = true; moved;) {
    moved = false
    for (const g of analysis.groups) {
      if (g.kind === 'prefix' && g.start === pos) { pos = g.end; moved = true }
    }
  }
  return Math.min(pos, length)
}
