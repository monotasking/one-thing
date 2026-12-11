import type { Analysis, Group } from './inline-tokens'

export function splitValueAt(analysis: Analysis, value: string, pos: number): { left: string; right: string; at: number } {
  let at = Math.max(0, Math.min(value.length, pos))

  for (let guard = 0; guard < 8; guard++) {
    const moved = moveOutOfMarks(analysis, at)
    if (moved === at) break
    at = moved
  }

  const wrapping = analysis.groups
    .filter(g => isPairKind(g) && g.start < at && at < g.end)
    .sort((x, y) => (y.end - y.start) - (x.end - x.start))
  const opens = wrapping.map(g => value.slice(g.start, openEnd(analysis, g)))
  const closes = wrapping.map(g => value.slice(closeStart(analysis, g), g.end))
  const left = value.slice(0, at) + [...closes].reverse().join('')
  const right = opens.join('') + value.slice(at)
  return { left, right, at }
}

function isPairKind(g: Group): boolean {
  return g.kind === 'strong' || g.kind === 'emphasis' || g.kind === 'delete' || g.kind === 'code'
}

function openEnd(analysis: Analysis, g: Group): number {
  let end = g.start
  for (const token of analysis.tokens) {
    if (token.kind === 'mark' && token.groups[token.groups.length - 1] === g.id && token.from === end) end = token.to
  }
  return end
}

function closeStart(analysis: Analysis, g: Group): number {
  let start = g.end
  for (const token of [...analysis.tokens].reverse()) {
    if (token.kind === 'mark' && token.groups[token.groups.length - 1] === g.id && token.to === start) start = token.from
  }
  return start
}

function moveOutOfMarks(analysis: Analysis, at: number): number {
  for (const g of analysis.groups) {
    if (!(g.start < at && at < g.end)) continue
    if (g.kind === 'link') return g.end
    if (!isPairKind(g)) continue
    const inner = openEnd(analysis, g)
    const tail = closeStart(analysis, g)
    if (at <= inner) return g.start
    if (at >= tail) return g.end
  }
  return at
}
