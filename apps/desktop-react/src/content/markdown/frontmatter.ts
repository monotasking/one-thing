import { parse as parseYaml } from 'yaml'
import type { BlockModel, PropertyEntry, PropertyValue } from '../model/blocks'


export interface FrontmatterHead {
  block: BlockModel
  end: number
}

const CLOSING_LINE = /^(?:---|\.\.\.)[ \t]*$/

export function readFrontmatter(text: string): FrontmatterHead | undefined {
  if (!text.startsWith('---')) return undefined

  const firstLineEnd = text.indexOf('\n')
  if (firstLineEnd === -1) return undefined
  if (text.slice(0, firstLineEnd).replace(/\r$/, '').trimEnd() !== '---') return undefined

  let pos = firstLineEnd + 1
  while (pos <= text.length) {
    const lineEnd = text.indexOf('\n', pos)
    const atEof = lineEnd === -1
    const end = atEof ? text.length : lineEnd
    const line = text.slice(pos, end).replace(/\r$/, '')

    if (CLOSING_LINE.test(line)) {
      const bodyStart = atEof ? text.length : lineEnd + 1
      const source = text.slice(0, bodyStart)
      const yaml = text.slice(firstLineEnd + 1, pos)
      return { block: toBlock(yaml, source), end: bodyStart }
    }
    if (atEof) return undefined
    pos = lineEnd + 1
  }
  return undefined
}

function toBlock(yaml: string, source: string): BlockModel {
  let data: unknown
  try {
    data = parseYaml(yaml)
  } catch {
    return { kind: 'source-fallback', reason: 'md:yaml', source }
  }

  if (data === null || data === undefined) return { kind: 'properties', entries: [], source }
  if (typeof data !== 'object' || Array.isArray(data)) {
    return { kind: 'source-fallback', reason: 'md:yaml', source }
  }

  const entries: PropertyEntry[] = []
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    entries.push({ key, value: toValue(value) })
  }
  return { kind: 'properties', entries, source }
}

function toValue(value: unknown): PropertyValue {
  if (typeof value === 'boolean') return { type: 'boolean', value }
  if (typeof value === 'number') return { type: 'number', text: String(value) }
  if (typeof value === 'string') return { type: 'text', text: value }
  if (value === null || value === undefined) return { type: 'text', text: '' }
  if (Array.isArray(value)) return { type: 'list', items: value.map(listItemText) }
  return { type: 'text', text: stableText(value) }
}

function listItemText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return stableText(value)
}

function stableText(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}
