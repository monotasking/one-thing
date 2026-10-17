import { z } from 'zod'
import type { FoldedAssistantMessage, FoldedMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import type { Inline, Ref } from '@onething/contract/shapes'
import type { ModelMessage } from '@onething/contract/stages'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { estimateMessages, type Gauge } from './history-compact-gauge.js'
import type { IndexLines } from './history-compact-settings.js'
import { KEEP_LAST_TURNS, attachmentLabel, compactedMessage, isSummary, rollOut, rollableCount, splitTurns, type Turn } from './history-compact-turns.js'

export const HISTORY_COMPACT_INDEX_RECORD = 'ext/history-compact/index'
export const INDEX_MAX_LINES = 50
export const INDEX_LINE_MAX_CHARS = 80
export const NO_TEXT = '(无文字)'

export interface IndexEntry {
  readonly time: number | null
  readonly user: string
  readonly assistant: string
  readonly tools: number
}

export interface HistoryIndex {
  readonly entries: readonly IndexEntry[]
  readonly earlier: number
}

export const EMPTY_INDEX: HistoryIndex = { entries: [], earlier: 0 }

const indexRecordSchema = z.object({
  throughMessageId: z.string(),
  entries: z.array(z.object({ time: z.number().nullable(), user: z.string(), assistant: z.string(), tools: z.number().int().min(0) })),
  earlier: z.number().int().min(0),
})

export function firstLine(text: string): string {
  const line = text.split('\n').map((s) => s.trim()).find((s) => s.length > 0) ?? ''
  const chars = Array.from(line)
  return chars.length <= INDEX_LINE_MAX_CHARS ? line : `${chars.slice(0, INDEX_LINE_MAX_CHARS - 1).join('')}…`
}

function textOf(value: Inline | Ref): string {
  if (typeof value === 'string') return value
  return `[长文本 ${'ref' in value ? value.ref.bytes : value.bytes} 字节]`
}

export function entryOf(user: FoldedUserMessage | undefined, assistants: readonly FoldedAssistantMessage[]): IndexEntry {
  const userText = user === undefined ? '' : firstLine(textOf(user.content))
  const userLine = [userText, ...(user?.attachments ?? []).map((a) => attachmentLabel(a.name))].filter((s) => s.length > 0).join(' ')
  const parts = assistants.flatMap((m) => m.parts)
  const assistantLine = parts.flatMap((p) => (p.kind === 'text' ? [firstLine(textOf(p.content))] : [])).find((s) => s.length > 0) ?? ''
  return {
    time: user?.time ?? null,
    user: userLine.length > 0 ? userLine : NO_TEXT,
    assistant: assistantLine.length > 0 ? assistantLine : NO_TEXT,
    tools: parts.filter((p) => p.kind === 'tool').length,
  }
}

export function entryOfTurn(turn: Turn, folded: ReadonlyMap<string, FoldedMessage>): IndexEntry {
  const found = turn.messages.map((m) => folded.get(m.id))
  const user = found.find((m): m is FoldedUserMessage => m?.role === 'user')
  const assistants = found.filter((m): m is FoldedAssistantMessage => m?.role === 'assistant')
  return entryOf(user, assistants)
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function formatTime(time: number): string {
  const d = new Date(time)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function renderEntry(entry: IndexEntry): string {
  const when = entry.time === null ? '' : `[${formatTime(entry.time)}] `
  const tools = entry.tools > 0 ? ` (工具 ${entry.tools} 次)` : ''
  return `- ${when}用户: ${entry.user} → 助手: ${entry.assistant}${tools}`
}

export function renderIndex(index: HistoryIndex): string {
  const lines = [`此前 ${index.entries.length + index.earlier} 轮已滚出上下文:`, ...index.entries.map(renderEntry)]
  if (index.earlier > 0) lines.push(`更早的 ${index.earlier} 轮已滚出上下文。`)
  return lines.join('\n')
}

export function mergeIndex(prior: HistoryIndex, rolled: readonly IndexEntry[]): HistoryIndex {
  const entries = [...prior.entries, ...rolled]
  const overflow = Math.max(0, entries.length - INDEX_MAX_LINES)
  return { entries: entries.slice(overflow), earlier: prior.earlier + overflow }
}

async function priorIndex(api: ExtensionApi, sessionId: string, lead: readonly ModelMessage[], compactedThrough: string | null): Promise<HistoryIndex> {
  if (compactedThrough === null || !lead.some(isSummary)) return EMPTY_INDEX
  const records = (await api.ledger.read(sessionId)).filter((r) => r.type === HISTORY_COMPACT_INDEX_RECORD)
  const matching = records
    .map((r) => indexRecordSchema.safeParse(r.data))
    .flatMap((parsed) => (parsed.success && parsed.data.throughMessageId === compactedThrough ? [parsed.data] : []))
    .at(-1)
  if (matching === undefined) {
    api.log.warn('previous compaction left no index, the new index starts after it', { sessionId, throughMessageId: compactedThrough })
    return EMPTY_INDEX
  }
  return { entries: matching.entries, earlier: matching.earlier }
}

export interface IndexInput {
  readonly sessionId: string
  readonly messages: readonly ModelMessage[]
  readonly contextWindow: number
  readonly lines: IndexLines
  readonly fallbackFixed: number
}

interface RollCandidate {
  readonly count: number
  readonly index: HistoryIndex
  readonly summary: string
  readonly projected: number
}

export async function compactByIndex(api: ExtensionApi, gauge: Gauge, input: IndexInput): Promise<{ throughMessageId: string; summary: string } | undefined> {
  const thresholdLine = input.contextWindow * input.lines.threshold
  if (gauge.project(input.sessionId, input.messages, input.fallbackFixed) < thresholdLine) return undefined
  const { lead, turns } = splitTurns(input.messages)
  const rollable = rollableCount(turns, input.lines.threshold)
  const fold = await api.sessions.get(input.sessionId)
  const prior = await priorIndex(api, input.sessionId, lead, fold.compacted?.throughMessageId ?? null)
  const folded = new Map(fold.messages.map((m) => [m.id, m]))
  const entries = turns.slice(0, rollable).map((turn) => entryOfTurn(turn, folded))
  const turnEstimates = turns.map((t) => estimateMessages(t.messages))
  const candidates = Array.from({ length: rollable }, (_, i): RollCandidate => {
    const index = mergeIndex(prior, entries.slice(0, i + 1))
    const summary = renderIndex(index)
    const keptEstimate = turnEstimates.slice(i + 1).reduce((n, e) => n + e, 0)
    return { count: i + 1, index, summary, projected: gauge.projectEstimate(input.sessionId, estimateMessages([compactedMessage(summary)]) + keptEstimate, input.fallbackFixed) }
  })
  const targetLine = input.contextWindow * input.lines.target
  const chosen = candidates.find((c) => c.projected <= targetLine) ?? candidates[candidates.length - 1]
  if (chosen.projected >= thresholdLine) throw new Error(`压缩失败:滚到只剩最近 ${KEEP_LAST_TURNS} 轮,加上目录仍超出模型窗口的 ${Math.round(input.lines.threshold * 100)}%,请新开会话`)
  const { throughMessageId } = rollOut(turns, chosen.count)
  await api.ledger.append(input.sessionId, { type: HISTORY_COMPACT_INDEX_RECORD, data: { throughMessageId, ...chosen.index } })
  return { throughMessageId, summary: chosen.summary }
}
