import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import type { Inline } from '@onething/contract/shapes'
import { clipChars, contentText, firstLineOf, formatLocalTime, turnIndexOf, turnsOf, type SessionTurn } from '@onething/contract/session-turns'
import type { ModelMessage } from '@onething/contract/stages'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { estimateMessages, type Gauge } from './history-compact-gauge.js'
import type { IndexLines } from './history-compact-settings.js'
import { KEEP_LAST_TURNS, attachmentLabel, compactedMessage, rollOut, rollableCount, splitTurns } from './history-compact-turns.js'

export const INDEX_MAX_LINES = 50
export const INDEX_LINE_MAX_CHARS = 80
export const NO_TEXT = '(无文字)'
export const INDEX_LEDGER_NOTE = '这些轮仍在账本里,可按消息 id 读(每行末尾的 #<id>)。'

const INDEX_HEADER_HEAD = '此前 '
const INDEX_HEADER_TAIL = ' 轮已滚出上下文。'

const indexHeader = (total: number): string => `${INDEX_HEADER_HEAD}${total}${INDEX_HEADER_TAIL}`

export interface IndexEntry {
  readonly time: number | null
  readonly user: string
  readonly assistant: string
  readonly tools: number
  readonly messageId: string
}

export interface PriorSummary {
  readonly turns: number | null
}

export type IndexItem =
  | { readonly kind: 'summary'; readonly turns: number | null }
  | { readonly kind: 'turn'; readonly entry: IndexEntry }

export interface HistoryIndex {
  readonly total: number
  readonly items: readonly IndexItem[]
  readonly earlier: number
}

function firstLine(text: string): string {
  return clipChars(firstLineOf(text), INDEX_LINE_MAX_CHARS)
}

export function entryOf(turn: SessionTurn): IndexEntry {
  const userText = turn.user === null ? '' : firstLine(contentText(turn.user.content))
  const userLine = [userText, ...(turn.user?.attachments ?? []).map((a) => attachmentLabel(a.name))].filter((s) => s.length > 0).join(' ')
  const parts = turn.assistants.flatMap((m) => m.parts)
  const assistantLine = parts.flatMap((p) => (p.kind === 'text' ? [firstLine(contentText(p.content))] : [])).find((s) => s.length > 0) ?? ''
  return {
    time: turn.user?.time ?? null,
    user: userLine.length > 0 ? userLine : NO_TEXT,
    assistant: assistantLine.length > 0 ? assistantLine : NO_TEXT,
    tools: parts.filter((p) => p.kind === 'tool').length,
    messageId: turn.id,
  }
}

export function renderEntry(entry: IndexEntry): string {
  const when = entry.time === null ? '' : `[${formatLocalTime(entry.time)}] `
  const tools = entry.tools > 0 ? ` (工具 ${entry.tools} 次)` : ''
  return `- ${when}用户: ${entry.user} → 助手: ${entry.assistant}${tools} #${entry.messageId}`
}

export function renderItem(item: IndexItem): string {
  if (item.kind === 'turn') return renderEntry(item.entry)
  return item.turns === null ? '- [此前对话的摘要]' : `- [此前 ${item.turns} 轮的摘要]`
}

function turnsIn(item: IndexItem): number {
  return item.kind === 'turn' ? 1 : item.turns ?? 0
}

export function buildIndex(turns: readonly SessionTurn[], rolled: number, summary: PriorSummary | null): HistoryIndex {
  const covered = summary?.turns ?? 0
  const rows = turns.slice(covered, rolled).map((turn): IndexItem => ({ kind: 'turn', entry: entryOf(turn) }))
  const items: readonly IndexItem[] = summary === null ? rows : [{ kind: 'summary', turns: summary.turns }, ...rows]
  const dropped = items.slice(0, Math.max(0, items.length - INDEX_MAX_LINES))
  return { total: rolled, items: items.slice(dropped.length), earlier: dropped.reduce((n, item) => n + turnsIn(item), 0) }
}

export function renderIndex(index: HistoryIndex): string {
  const lines = [indexHeader(index.total), INDEX_LEDGER_NOTE, ...index.items.map(renderItem)]
  if (index.earlier > 0) lines.push(`更早的 ${index.earlier} 轮没有列出。`)
  return lines.join('\n')
}

export function isIndexText(summary: Inline): boolean {
  if (typeof summary !== 'string') return false
  const [header, note] = summary.split('\n', 2)
  return note === INDEX_LEDGER_NOTE && header.startsWith(INDEX_HEADER_HEAD) && header.endsWith(INDEX_HEADER_TAIL)
}

async function priorSummary(api: ExtensionApi, sessionId: string, turns: readonly SessionTurn[]): Promise<PriorSummary | null> {
  const last = (await api.ledger.read(sessionId))
    .flatMap((record) => (record.type === 'session/compacted' && !isIndexText(record.data.summary) ? [record.data.throughMessageId] : []))
    .at(-1)
  if (last === undefined) return null
  const index = turnIndexOf(turns, last)
  return { turns: index < 0 ? null : index + 1 }
}

function turnsThrough(turns: readonly SessionTurn[], messageId: string): number {
  const index = turnIndexOf(turns, messageId)
  if (index < 0) throw new Error(`目录生成失败:落点 ${messageId} 不在会话的折账里`)
  return index + 1
}

export interface IndexInput {
  readonly sessionId: string
  readonly runId: string
  readonly messages: readonly ModelMessage[]
  readonly contextWindow: number
  readonly lines: IndexLines
  readonly fallbackFixed: number
}

interface RollCandidate {
  readonly count: number
  readonly summary: string
  readonly projected: number
}

export async function compactByIndex(api: ExtensionApi, gauge: Gauge, input: IndexInput): Promise<{ throughMessageId: string; summary: string } | undefined> {
  const thresholdLine = input.contextWindow * input.lines.threshold
  if (gauge.project(input.sessionId, input.messages, input.fallbackFixed) < thresholdLine) return undefined
  const { turns } = splitTurns(input.messages)
  const rollable = rollableCount(turns, input.lines.threshold)
  const folded = await api.sessions.get(input.sessionId)
  const branchId = folded.messages.find((m) => m.role === 'assistant' && m.id === input.runId)?.branchId ?? ROOT_BRANCH_ID
  const sessionTurns = turnsOf(await api.sessions.messagesOnBranch(input.sessionId, branchId))
  const summary = await priorSummary(api, input.sessionId, sessionTurns)
  const turnEstimates = turns.map((t) => estimateMessages(t.messages))
  const candidates = Array.from({ length: rollable }, (_, i): RollCandidate => {
    const text = renderIndex(buildIndex(sessionTurns, turnsThrough(sessionTurns, turns[i].throughMessageId), summary))
    const keptEstimate = turnEstimates.slice(i + 1).reduce((n, e) => n + e, 0)
    return { count: i + 1, summary: text, projected: gauge.projectEstimate(input.sessionId, estimateMessages([compactedMessage(text)]) + keptEstimate, input.fallbackFixed) }
  })
  const targetLine = input.contextWindow * input.lines.target
  const chosen = candidates.find((c) => c.projected <= targetLine) ?? candidates[candidates.length - 1]
  if (chosen.projected >= thresholdLine) throw new Error(`压缩失败:滚到只剩最近 ${KEEP_LAST_TURNS} 轮,加上目录仍超出模型窗口的 ${Math.round(input.lines.threshold * 100)}%,请新开会话`)
  return { throughMessageId: rollOut(turns, chosen.count).throughMessageId, summary: chosen.summary }
}
