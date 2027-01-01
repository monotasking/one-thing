import { asToolResultRef, type PageResultReference } from '../../data/page-results'
import { languageIdOfExtension } from '../../data/languages'
import type { ProjectedToolCall } from '../model/segments'


export function toolResultReference(call: ProjectedToolCall): PageResultReference | undefined {
  return asToolResultRef(call.result)
}

export function toolFaultText(call: ProjectedToolCall): string | undefined {
  if (call.status === 'completed') return undefined
  const text = (call.error ?? call.rejectionReason)?.trim()
  return text ? text : undefined
}

export function toolOutputText(call: ProjectedToolCall): string | undefined {
  const result = call.result
  if (typeof result === 'string') return result
  if (!isRecord(result)) return undefined

  const content = result.content
  if (Array.isArray(content)) {
    const text = content
      .filter((part): part is Record<string, unknown> => isRecord(part) && part.type === 'text')
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
    if (text) return text
  }

  if (typeof result.output === 'string') return result.output
  return undefined
}

export function toolDetails(call: ProjectedToolCall): Record<string, unknown> | undefined {
  const result = call.result
  if (!isRecord(result)) return undefined
  if (isRecord(result.details)) return result.details
  if (isRecord(result.metadata)) return result.metadata
  return undefined
}

export function detailNumber(call: ProjectedToolCall, key: string): number | undefined {
  const value = toolDetails(call)?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function detailString(call: ProjectedToolCall, key: string): string | undefined {
  const value = toolDetails(call)?.[key]
  return typeof value === 'string' && value ? value : undefined
}

export interface ToolChanges {
  filePath?: string
  additions?: number
  deletions?: number
  diff?: string
}

export function toolChanges(call: ProjectedToolCall): ToolChanges | undefined {
  const changes = call.changes
  if (!isRecord(changes)) return undefined
  return {
    ...(typeof changes.filePath === 'string' ? { filePath: changes.filePath } : {}),
    ...(typeof changes.additions === 'number' ? { additions: changes.additions } : {}),
    ...(typeof changes.deletions === 'number' ? { deletions: changes.deletions } : {}),
    ...(typeof changes.diff === 'string' ? { diff: changes.diff } : {}),
  }
}

export function toolKind(call: ProjectedToolCall): string | undefined {
  return detailString(call, 'kind')
}

export interface ToolLocation {
  path: string
  line?: number
}

export function toolLocations(call: ProjectedToolCall): ToolLocation[] | undefined {
  const raw = toolDetails(call)?.locations
  if (!Array.isArray(raw)) return undefined
  const out: ToolLocation[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.path !== 'string' || !item.path) continue
    const line = typeof item.line === 'number' && Number.isInteger(item.line) && item.line > 0 ? item.line : undefined
    out.push(line === undefined ? { path: item.path } : { path: item.path, line })
  }
  return out.length > 0 ? out : undefined
}

export function toolTerminalId(call: ProjectedToolCall): string | undefined {
  return detailString(call, 'terminalId')
}

export type ToolPhase = 'pending' | 'in_progress'

export function toolPhase(call: ProjectedToolCall): ToolPhase | undefined {
  const value = detailString(call, 'status')
  return value === 'pending' || value === 'in_progress' ? value : undefined
}

export function argString(call: ProjectedToolCall, ...keys: string[]): string | undefined {
  const args = call.arguments as Record<string, unknown> | undefined
  if (!args) return undefined
  for (const key of keys) {
    const value = args[key]
    if (typeof value === 'string' && value) return value
    if (typeof value === 'number') return String(value)
  }
  return undefined
}

export function basename(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return normalized.split('/').filter(Boolean).pop() || path
}

export function langFromPath(path: string | undefined): string | null {
  if (!path) return null
  const match = /\.([a-z0-9]+)$/i.exec(basename(path))
  if (!match) return null
  return languageIdOfExtension(match[1])
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
