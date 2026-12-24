import type { TimelineEntry } from '@onething/contract/session-branch'
import { COMPACTED_MESSAGE_ID_PREFIX, type ModelContentPart, type ModelMessage } from '@onething/contract/stages'

export const KEEP_LAST_TURNS = 4

export const attachmentLabel = (name: string): string => `[附件 ${name}]`

export function messageText(message: ModelMessage): string {
  return message.content.map(partText).filter((s) => s.length > 0).join('\n')
}

function partText(part: ModelContentPart): string {
  switch (part.kind) {
    case 'text': return part.text
    case 'reasoning': return ''
    case 'image':
    case 'document': return attachmentLabel(part.name)
    case 'tool_use': return `[调用 ${part.name} ${JSON.stringify(part.input ?? {})}]`
    case 'tool_result': return [`[${part.isError ? '工具出错' : '工具结果'} ${part.toolUseId}]`, part.content, ...(part.media ?? []).map((media) => attachmentLabel(media.name))].join('\n')
  }
}

export const isSummary = (message: ModelMessage): boolean => message.role === 'user' && message.id.startsWith(COMPACTED_MESSAGE_ID_PREFIX)

export const compactedMessage = (summary: string): ModelMessage => ({ id: `${COMPACTED_MESSAGE_ID_PREFIX}next`, role: 'user', content: [{ kind: 'text', text: summary }] })

export interface Turn {
  readonly messages: readonly ModelMessage[]
  readonly throughMessageId: string
}

export interface Compaction {
  readonly throughMessageId: string
  readonly summary: string
}

export function landableOf(timeline: readonly TimelineEntry[]): ReadonlySet<string> {
  const insideRuns = new Set<string>()
  let lastRunId: string | null = null
  let since: string[] = []
  for (const entry of timeline) {
    if (entry.kind === 'user') {
      since.push(entry.message.id)
      continue
    }
    if (entry.message.id === lastRunId) for (const id of since) insideRuns.add(id)
    lastRunId = entry.message.id
    since = []
  }
  return new Set(timeline.map((entry) => entry.message.id).filter((id) => !insideRuns.has(id)))
}

export function splitTurns(messages: readonly ModelMessage[], landable: ReadonlySet<string>): { readonly lead: readonly ModelMessage[]; readonly turns: readonly Turn[] } {
  const lead: ModelMessage[] = []
  const turns: Array<{ messages: ModelMessage[]; throughMessageId: string }> = []
  let pending: ModelMessage[] = []
  for (const message of messages) {
    if (isSummary(message)) { lead.push(message); continue }
    if (message.role === 'system' || !landable.has(message.id)) { pending.push(message); continue }
    if (message.role === 'user') {
      turns.push({ messages: [...pending, message], throughMessageId: message.id })
      pending = []
      continue
    }
    const current = turns[turns.length - 1]
    if (current === undefined) { lead.push(...pending, message); pending = []; continue }
    current.messages.push(...pending, message)
    current.throughMessageId = message.id
    pending = []
  }
  if (turns.length > 0) turns[turns.length - 1].messages.push(...pending)
  return { lead, turns }
}

export function rollableCount(turns: readonly Turn[], threshold: number): number {
  const count = turns.length - KEEP_LAST_TURNS
  if (count < 1) throw new Error(`压缩失败:最近 ${turns.length} 轮本身就超出模型窗口的 ${Math.round(threshold * 100)}%,压不下去,请新开会话`)
  return count
}

export function rollOut(turns: readonly Turn[], count: number): { readonly rolled: readonly Turn[]; readonly kept: readonly Turn[]; readonly throughMessageId: string } {
  return { rolled: turns.slice(0, count), kept: turns.slice(count), throughMessageId: turns[count - 1].throughMessageId }
}
