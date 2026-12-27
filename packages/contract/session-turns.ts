import { branchChainOf, branchTimeline, messagesOnBranch, onChain, type BranchLink, type TimelineEntry, type TimelineUser } from './session-branch.js'
import type { FoldedAssistantMessage, FoldedPart, FoldedSession, FoldedUserMessage } from './session-fold.js'
import type { ToolResult } from './session-records.js'
import type { Inline, Ref } from './shapes.js'
import type { TurnBlock } from './stages.js'

export interface SessionTurn {
  readonly id: string
  readonly time: number
  readonly run: FoldedAssistantMessage | null
  readonly entries: readonly TimelineEntry[]
}

export function turnsOf(timeline: readonly TimelineEntry[]): SessionTurn[] {
  const turns: Array<{ run: FoldedAssistantMessage | null; entries: TimelineEntry[] }> = []
  let waiting: TimelineUser[] = []
  for (const entry of timeline) {
    if (entry.kind === 'user') {
      waiting.push(entry)
      continue
    }
    const current = turns.at(-1)
    if (current !== undefined && current.run?.id === entry.message.id) current.entries.push(...waiting, entry)
    else turns.push({ run: entry.message, entries: [...waiting, entry] })
    waiting = []
  }
  if (waiting.length > 0) turns.push({ run: null, entries: waiting })
  return turns.map(({ run, entries }) => ({ id: entries[0].message.id, time: entries[0].message.time, run, entries }))
}

export function turnIndexOf(turns: readonly SessionTurn[], messageId: string): number {
  return turns.findIndex((turn) => turn.entries.some((entry) => entry.message.id === messageId))
}

export interface SessionPage {
  readonly branchId: string
  readonly fold: FoldedSession
  readonly hasMoreBefore: boolean
  readonly before: string | null
  readonly messagesBefore: number
  readonly blocksBefore: readonly TurnBlock[] | null
  readonly chain: readonly BranchLink[]
}

export function pageOf(fold: FoldedSession, branchId: string, options: { readonly before?: string; readonly limit: number }): SessionPage | null {
  const timeline = branchTimeline(fold, branchId)
  const turns = turnsOf(timeline)
  const end = options.before === undefined ? turns.length : turnIndexOf(turns, options.before)
  if (end < 0) return null
  let start = end
  let count = 0
  while (start > 0 && count < options.limit) {
    start -= 1
    count += messageIdsOf(turns[start]).size
  }
  const newest = end === turns.length
  const placed = new Set(timeline.map((entry) => entry.message.id))
  const ids = new Set(turns.slice(start, end).flatMap((turn) => [...messageIdsOf(turn)]))
  if (newest) for (const message of messagesOnBranch(fold, branchId)) if (message.role === 'user' && !message.deleted && message.queuedFor !== undefined && !placed.has(message.id)) ids.add(message.id)
  const chain = branchChainOf(fold, branchId)
  const onThisChain = onChain(chain)
  const reach = reachOf(turns)
  const inPage = (item: { readonly seq: number }): boolean => {
    const owner = ownerTurnOf(reach, item.seq)
    return owner >= start && (owner < end || (newest && owner === turns.length))
  }
  const runs = new Set(turns.slice(start, end).flatMap((turn) => (turn.run === null ? [] : [turn.run.id])))
  const before = turns.slice(0, start)
  return {
    branchId,
    fold: {
      meta: fold.meta, branches: fold.branches, currentBranchId: fold.currentBranchId, lastSeq: fold.lastSeq, handles: fold.handles, readThrough: fold.readThrough,
      messages: fold.messages.filter((message) => ids.has(message.id)),
      notices: fold.notices.filter((notice) => onThisChain(notice) && inPage(notice)),
      compactions: fold.compactions.filter(inPage),
      permissions: fold.permissions.filter((permission) => runs.has(permission.runId)),
      ext: Object.fromEntries(Object.entries(fold.ext).map(([id, node]) => [id, Array.isArray(node) ? node.filter((record: { readonly seq: number }) => inPage(record)) : node])),
    },
    hasMoreBefore: start > 0,
    before: start > 0 ? turns[start].id : null,
    messagesBefore: before.reduce((n, turn) => n + messageIdsOf(turn).size, 0),
    blocksBefore: before.filter((turn) => turn.run !== null).at(-1)?.run?.environmentBlocks ?? null,
    chain,
  }
}

function messageIdsOf(turn: SessionTurn): Set<string> {
  return new Set(turn.entries.map((entry) => entry.message.id))
}

function reachOf(turns: readonly SessionTurn[]): number[] {
  let furthest = Number.NEGATIVE_INFINITY
  return turns.map((turn) => {
    for (const entry of turn.entries) furthest = Math.max(furthest, entry.at)
    return furthest
  })
}

function ownerTurnOf(reach: readonly number[], seq: number): number {
  let low = 0
  let high = reach.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (reach[middle] > seq) high = middle
    else low = middle + 1
  }
  return low
}

const FAILURE_REASON_CHARS = 60

export function finalTextOf(message: FoldedAssistantMessage): string {
  const texts = message.parts.flatMap((part) => (part.kind === 'text' && typeof part.content === 'string' ? [{ requestIndex: part.requestIndex, text: part.content }] : []))
  const last = texts.at(-1)?.requestIndex
  return texts.filter((part) => part.requestIndex === last).map((part) => part.text).join('')
}

export function failureReply(reason: string): string {
  const first = reason.split(/[。.!！?？\n]/).map((piece) => piece.trim()).find((piece) => piece.length > 0) ?? reason.trim()
  const short = Array.from(first).slice(0, FAILURE_REASON_CHARS).join('')
  return `这一轮没成:${short.length > 0 ? short : '原因不明'}`
}

export function firstLineOf(text: string): string {
  return text.split('\n').map((line) => line.trim()).find((line) => line.length > 0) ?? ''
}

export function clipChars(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}

export function formatLocalTime(ms: number): string {
  const date = new Date(ms)
  return `${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`
}

export function blobPlaceholder(bytes: number): string {
  return `[长文本 ${bytes} 字节,存在 blob 里,这里读不到]`
}

export function contentText(content: Inline | Ref): string {
  if (typeof content === 'string') return content
  return blobPlaceholder('ref' in content ? content.ref.bytes : content.bytes)
}

function twoDigits(n: number): string {
  return String(n).padStart(2, '0')
}

const PREVIEW_CHARS = 200

export function entryLines(entry: TimelineEntry): string[] {
  return entry.kind === 'user' ? userLines(entry.message) : entry.parts.flatMap(partLines)
}

export function runEnding(message: FoldedAssistantMessage): string | null {
  if (message.status === 'streaming') return '(这一轮还在跑)'
  if (message.status === 'failed') return `(失败: ${message.error?.message ?? '没有原因'})`
  if (message.status === 'aborted') return '(被中止)'
  if (message.status === 'rejected') return `(被拒: ${message.rejectedReason ?? '没有原因'})`
  return null
}

function userLines(user: FoldedUserMessage): string[] {
  const speaker = user.source === 'user' ? '用户' : `用户(${user.source})`
  return [...spoken(speaker, contentText(user.content)), ...user.attachments.map((attachment) => `[附件 ${attachment.name}]`)]
}

function partLines(part: FoldedPart): string[] {
  if (part.kind === 'tool') return [`[调用 ${part.toolId} ${clipChars(JSON.stringify(part.args ?? {}), PREVIEW_CHARS)}]`, toolResultLine(part)]
  if (part.kind === 'image') return ['[图片]']
  return part.kind === 'text' ? spoken('助手', contentText(part.content)) : []
}

function toolResultLine(part: Extract<FoldedPart, { readonly kind: 'tool' }>): string {
  if (part.result === undefined) return '[结果] (还没有结果)'
  return `${part.ok === false ? '[出错]' : '[结果]'} ${resultPreview(part.result)}`
}

function resultPreview(result: ToolResult): string {
  if ('ref' in result) return blobPlaceholder(result.ref.bytes)
  return typeof result.text === 'string' ? clipChars(result.text.replace(/\s+/g, ' ').trim(), PREVIEW_CHARS) : blobPlaceholder(result.text.ref.bytes)
}

function spoken(speaker: string, text: string): string[] {
  const [first, ...rest] = text.split('\n')
  return [`${speaker}: ${first}`, ...rest]
}
