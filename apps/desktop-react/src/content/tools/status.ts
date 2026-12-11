import type { MessageKey, TFn } from '../../i18n'


export type ToolTone = 'ok' | 'bad' | 'busy' | 'warn' | 'unknown'

const TOOL_TONES: Record<string, ToolTone> = {
  pending: 'busy',
  queued: 'busy',
  received: 'busy',
  executing: 'busy',
  'input-streaming': 'busy',
  completed: 'ok',
  failed: 'bad',
  cancelled: 'bad',
}

export function toolTone(status: string): ToolTone {
  return TOOL_TONES[status] ?? 'unknown'
}

export const EXPANDABLE_STATUSES: ReadonlySet<string> = new Set([
  'completed',
  'failed',
  'cancelled',
  'executing',
])

const TOOL_STATUS_KEYS: Record<string, MessageKey> = {
  pending: 'chat.tool.pending',
  queued: 'chat.tool.queued',
  received: 'chat.tool.received',
  executing: 'chat.tool.executing',
  completed: 'chat.tool.completed',
  failed: 'chat.tool.failed',
  cancelled: 'chat.tool.cancelled',
  'input-streaming': 'chat.tool.inputStreaming',
}

export function toolStatusLabel(t: TFn, status: string): string {
  const key = TOOL_STATUS_KEYS[status]
  return key ? t(key) : status
}

export { formatDuration } from '../../format/quantity'
