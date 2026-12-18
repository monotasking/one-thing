import type { Inline } from '@onething/contract/shapes'
import { branchTimeline, entryKey, numberedTimeline, type TimelineUser } from '@onething/contract/session-branch'
import { clipChars, contentText, firstLineOf, formatLocalTime, turnIndexOf, turnsOf, type SessionTurn } from '@onething/contract/session-turns'
import type { ModelMessage } from '@onething/contract/stages'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { IndexLines } from './history-compact-settings.js'
import { KEEP_LAST_TURNS, attachmentLabel, compactedMessage, landableOf, rollableCount, splitTurns, type Compaction } from './history-compact-turns.js'

export const INDEX_MAX_LINES = 50
export const INDEX_LINE_MAX_CHARS = 80
export const NO_TEXT = '(无文字)'
export const INDEX_LEDGER_NOTE = '这些轮仍在账本里,要细节用 read 读 #0,offset 写每行末尾的第几条。'
export const LEGACY_INDEX_LEDGER_NOTE = '这些轮仍在账本里,可按消息 id 读(每行末尾的 #<id>)。'

const INDEX_HEADER_HEAD = '此前 '
const INDEX_HEADER_TAIL = ' 轮已滚出上下文。'

const indexHeader = (total: number): string => `${INDEX_HEADER_HEAD}${total}${INDEX_HEADER_TAIL}`

export interface IndexEntry {
  readonly time: number | null
  readonly user: string
  readonly assistant: string
  readonly tools: number
  readonly entry: number
}

export interface PriorSummary {
  readonly turns: number
}

export type IndexItem =
  | { readonly kind: 'summary'; readonly turns: number }
  | { readonly kind: 'turn'; readonly entry: IndexEntry }

export interface HistoryIndex {
  readonly total: number
  readonly items: readonly IndexItem[]
  readonly earlier: number
}

function firstLine(text: string): string {
  return clipChars(firstLineOf(text), INDEX_LINE_MAX_CHARS)
}

export function entryOf(turn: SessionTurn, numberOf: (key: string) => number): IndexEntry {
  const user = turn.entries.find((entry): entry is TimelineUser => entry.kind === 'user')?.message ?? null
  const userText = user === null ? '' : firstLine(contentText(user.content))
  const userLine = [userText, ...(user?.attachments ?? []).map((a) => attachmentLabel(a.name))].filter((s) => s.length > 0).join(' ')
  const parts = turn.entries.flatMap((entry) => (entry.kind === 'step' ? entry.parts : []))
  const assistantLine = parts.flatMap((p) => (p.kind === 'text' ? [firstLine(contentText(p.content))] : [])).find((s) => s.length > 0) ?? ''
  return {
    time: user?.time ?? null,
    user: userLine.length > 0 ? userLine : NO_TEXT,
    assistant: assistantLine.length > 0 ? assistantLine : NO_TEXT,
    tools: parts.filter((p) => p.kind === 'tool').length,
    entry: numberOf(turn.id),
  }
}

export function renderEntry(entry: IndexEntry): string {
  const when = entry.time === null ? '' : `[${formatLocalTime(entry.time)}] `
  const tools = entry.tools > 0 ? ` (工具 ${entry.tools} 次)` : ''
  return `- ${when}用户: ${entry.user} → 助手: ${entry.assistant}${tools} 第 ${entry.entry} 条`
}

export function renderItem(item: IndexItem): string {
  if (item.kind === 'turn') return renderEntry(item.entry)
  return `- [此前 ${item.turns} 轮的摘要]`
}

function turnsIn(item: IndexItem): number {
  return item.kind === 'turn' ? 1 : item.turns
}

export function buildIndex(turns: readonly SessionTurn[], rolled: number, summary: PriorSummary | null, numberOf: (key: string) => number): HistoryIndex {
  const covered = summary?.turns ?? 0
  const rows = turns.slice(covered, rolled).map((turn): IndexItem => ({ kind: 'turn', entry: entryOf(turn, numberOf) }))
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
  return (note === INDEX_LEDGER_NOTE || note === LEGACY_INDEX_LEDGER_NOTE) && header.startsWith(INDEX_HEADER_HEAD) && header.endsWith(INDEX_HEADER_TAIL)
}

async function priorSummary(api: ExtensionApi, sessionId: string, turns: readonly SessionTurn[]): Promise<PriorSummary | null> {
  const covered = (await api.ledger.read(sessionId))
    .flatMap((record) => (record.type === 'session/compacted' && !isIndexText(record.data.summary) ? [turnIndexOf(turns, record.data.throughMessageId)] : []))
    .filter((index) => index >= 0)
  return covered.length === 0 ? null : { turns: Math.max(...covered) + 1 }
}

function turnsThrough(turns: readonly SessionTurn[], messageId: string): number {
  const index = turnIndexOf(turns, messageId)
  if (index < 0) throw new Error(`目录生成失败:落点 ${messageId} 不在会话的折账里`)
  return index + 1
}

export interface IndexInput {
  readonly sessionId: string
  readonly branchId: string
  readonly messages: readonly ModelMessage[]
  readonly contextWindow: number
  readonly lines: IndexLines
  readonly project: (messages: readonly ModelMessage[]) => number
}

interface RollCandidate {
  readonly throughMessageId: string
  readonly summary: string
  readonly projected: number
}

export async function compactByIndex(api: ExtensionApi, input: IndexInput): Promise<Compaction | undefined> {
  if (input.project(input.messages) < input.contextWindow * input.lines.threshold) return undefined
  const candidates = await rollCandidates(api, input)
  const targetLine = input.contextWindow * input.lines.target
  return accepted(input, candidates.find((c) => c.projected <= targetLine) ?? candidates[candidates.length - 1])
}

export async function compactByIndexNow(api: ExtensionApi, input: IndexInput): Promise<Compaction> {
  const candidates = await rollCandidates(api, input)
  return accepted(input, candidates[candidates.length - 1])
}

async function rollCandidates(api: ExtensionApi, input: IndexInput): Promise<RollCandidate[]> {
  const fold = await api.sessions.get(input.sessionId)
  const timeline = branchTimeline(fold, input.branchId)
  const { turns } = splitTurns(input.messages, landableOf(timeline))
  const rollable = rollableCount(turns, input.lines.threshold)
  const sessionTurns = turnsOf(timeline)
  const summary = await priorSummary(api, input.sessionId, sessionTurns)
  const numbers = new Map(numberedTimeline(fold, input.branchId).map(({ entry, number }) => [entryKey(entry), number]))
  const numberOf = (key: string): number => numbers.get(key) ?? 0
  return Array.from({ length: rollable }, (_, i): RollCandidate => {
    const text = renderIndex(buildIndex(sessionTurns, turnsThrough(sessionTurns, turns[i].throughMessageId), summary, numberOf))
    const messages = [compactedMessage(text), ...turns.slice(i + 1).flatMap((turn) => turn.messages)]
    return { throughMessageId: turns[i].throughMessageId, summary: text, projected: input.project(messages) }
  })
}

function accepted(input: IndexInput, chosen: RollCandidate): Compaction {
  if (chosen.projected >= input.contextWindow * input.lines.threshold) throw new Error(`压缩失败:滚到只剩最近 ${KEEP_LAST_TURNS} 轮,加上目录仍超出模型窗口的 ${Math.round(input.lines.threshold * 100)}%,请新开会话`)
  return { throughMessageId: chosen.throughMessageId, summary: chosen.summary }
}
