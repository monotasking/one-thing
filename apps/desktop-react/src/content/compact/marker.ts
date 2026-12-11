import type {
  CoreContextCompactContent,
  CoreContextCompactProgress,
  CoreContextCompactStatus,
} from '@shared/engine/context-compact-content'

export interface CompactMarker {
  status: CoreContextCompactStatus
  summary: string
  compactedMessageCount: number
  error?: string
  compactedThroughMessageId?: string
  progress?: CoreContextCompactProgress
  contextSizeBefore?: number
  retainedContextSize?: number
}

export interface CompactMarkerSource {
  role?: string
  content?: unknown
}

export interface CompactFeedState {
  messages: readonly CompactMarkerSource[]
}

export interface CompactingReadout {
  on: boolean
  chunk: number
  totalChunks: number
}

const NOT_COMPACTING: CompactingReadout = { on: false, chunk: 0, totalChunks: 0 }

function isStatus(value: unknown): value is CoreContextCompactStatus {
  return value === 'compacting' || value === 'completed' || value === 'failed'
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined
}

export function parseCompactMarker(message: CompactMarkerSource | null | undefined): CompactMarker | null {
  if (!message || message.role !== 'system') return null
  const content = message.content
  if (typeof content !== 'string' || !content.includes('"context-compact"')) return null

  let parsed: Partial<CoreContextCompactContent> & { contextSizeBefore?: unknown; retainedContextSize?: unknown }
  try {
    parsed = JSON.parse(content) as typeof parsed
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  if (parsed.type !== 'context-compact' || !isStatus(parsed.status)) return null

  const marker: CompactMarker = {
    status: parsed.status,
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    compactedMessageCount: positiveInt(parsed.compactedMessageCount) ?? 0,
  }
  if (typeof parsed.error === 'string' && parsed.error) marker.error = parsed.error
  if (typeof parsed.compactedThroughMessageId === 'string' && parsed.compactedThroughMessageId) {
    marker.compactedThroughMessageId = parsed.compactedThroughMessageId
  }
  const chunk = positiveInt(parsed.progress?.chunk)
  const totalChunks = positiveInt(parsed.progress?.totalChunks)
  if (chunk !== undefined && totalChunks !== undefined) marker.progress = { chunk, totalChunks }
  const before = positiveInt(parsed.contextSizeBefore)
  if (before !== undefined) marker.contextSizeBefore = before
  const after = positiveInt(parsed.retainedContextSize)
  if (after !== undefined) marker.retainedContextSize = after

  return marker
}

export function selectCompacting(state: CompactFeedState): { progress?: CoreContextCompactProgress } | null {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const marker = parseCompactMarker(state.messages[i])
    if (!marker) continue
    if (marker.status !== 'compacting') return null
    return marker.progress ? { progress: marker.progress } : {}
  }
  return null
}

export function selectCompactingReadout(state: CompactFeedState): CompactingReadout {
  const compacting = selectCompacting(state)
  if (!compacting) return NOT_COMPACTING
  return {
    on: true,
    chunk: compacting.progress?.chunk ?? 0,
    totalChunks: compacting.progress?.totalChunks ?? 0,
  }
}
