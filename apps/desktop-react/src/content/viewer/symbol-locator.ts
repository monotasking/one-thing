
export interface SymbolLocator {
  locate(text: string, symbol: string, nearLine?: number): number | null
}

const DEFINITION_KEYWORDS = [
  'function',
  'class',
  'const',
  'let',
  'var',
  'def',
  'fn',
  'func',
  'type',
  'interface',
  'struct',
  'enum',
  'trait',
  'impl',
  'module',
  'namespace',
  'package',
]

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function wordPattern(symbol: string, flags = 'g'): RegExp {
  const escaped = escapeRegExp(symbol)
  return new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`, flags)
}

type DefinitionRank = 1 | 2 | 3

function rankOfLine(line: string, symbol: string): DefinitionRank | null {
  const word = wordPattern(symbol, '')
  const at = word.exec(line)
  if (!at) return null

  const before = line.slice(0, at.index)
  const after = line.slice(at.index + symbol.length)

  const lead = /([A-Za-z_][A-Za-z0-9_]*)\s+$/.exec(before)
  if (lead && DEFINITION_KEYWORDS.includes(lead[1])) return 1

  if (/^\s*(<[^<>]*>)?\s*\(/.test(after)) return 2

  if (/^\s*:?=(?![=>])/.test(after)) return 2

  if (/^\s*:\s*\S/.test(after)) return 2

  return 3
}

function distance(line: number, nearLine: number | undefined): number {
  return nearLine === undefined ? 0 : Math.abs(line - nearLine)
}

function pick(lines: readonly number[], nearLine: number | undefined): number | null {
  let best: number | null = null
  let bestGap = Number.POSITIVE_INFINITY
  for (const line of lines) {
    const gap = distance(line, nearLine)
    if (gap < bestGap) {
      best = line
      bestGap = gap
    }
  }
  return best
}

export const textSymbolLocator: SymbolLocator = {
  locate(text, symbol, nearLine) {
    const wanted = symbol.trim()
    if (!text || !wanted) return null

    const lines = text.split('\n')
    const buckets: Record<DefinitionRank, number[]> = { 1: [], 2: [], 3: [] }
    const word = wordPattern(wanted)

    for (let i = 0; i < lines.length; i += 1) {
      word.lastIndex = 0
      if (!word.test(lines[i])) continue
      const rank = rankOfLine(lines[i], wanted)
      if (rank !== null) buckets[rank].push(i + 1)
    }

    return pick(buckets[1], nearLine) ?? pick(buckets[2], nearLine) ?? pick(buckets[3], nearLine)
  },
}
