import type { FoldedAssistantMessage, FoldedMessage, FoldedPart, FoldedUserMessage } from '@onething/contract/session-fold'
import type { ToolResult } from '@onething/contract/session-records'
import type { Inline, Ref } from '@onething/contract/shapes'

export const HISTORY_SEARCH_TOOL = 'history_search'
export const HISTORY_READ_TOOL = 'history_read'
export const HISTORY_SEARCH_MAX_HITS = 20
export const HISTORY_READ_BUDGET_BYTES = 24 * 1024
export const MAIN_CHAT_LABEL = '主聊天'

const PREVIEW_CHARS = 200
const FIRST_LINE_CHARS = 80
const CONTEXT_LINE_CHARS = 120
const HIT_LINE_CHARS = 160
const HIT_LEAD_CHARS = 40
const NO_TEXT = '(无文字)'
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const SEARCH_HIDDEN_TOOLS: ReadonlySet<string> = new Set([HISTORY_SEARCH_TOOL, HISTORY_READ_TOOL])
const NO_HIDDEN_TOOLS: ReadonlySet<string> = new Set()

type ToolPart = Extract<FoldedPart, { readonly kind: 'tool' }>

export interface HistoryTurn {
  readonly id: string
  readonly time: number
  readonly user: FoldedUserMessage | null
  readonly assistants: readonly FoldedAssistantMessage[]
}

export type Since = { readonly kind: 'ago'; readonly ms: number } | { readonly kind: 'at'; readonly time: number }

export interface SearchedSession {
  readonly label: string
  readonly turns: readonly HistoryTurn[]
}

export interface SearchInput {
  readonly query: string
  readonly sessions: readonly SearchedSession[]
  readonly since: number | null
}

export interface ReadInput {
  readonly label: string
  readonly sessionId: string
  readonly thread: string | null
  readonly turns: readonly HistoryTurn[]
  readonly start: number
  readonly count: number
}

interface HistoryHit {
  readonly label: string
  readonly turn: HistoryTurn
  readonly lines: readonly string[]
  readonly hitLine: number
}

export function historyTurns(messages: readonly FoldedMessage[], callerRunId: string): HistoryTurn[] {
  const turns: Array<{ user: FoldedUserMessage | null; assistants: FoldedAssistantMessage[] }> = []
  for (const message of messages) {
    if (message.deleted) continue
    if (message.role === 'user') {
      turns.push({ user: message, assistants: [] })
      continue
    }
    const current = turns.at(-1)
    if (current === undefined) turns.push({ user: null, assistants: [message] })
    else current.assistants.push(message)
  }
  return turns
    .filter((turn) => !turn.assistants.some((assistant) => assistant.id === callerRunId))
    .map((turn) => {
      const opener = turn.user ?? turn.assistants[0]
      return { id: opener.id, time: opener.time, user: turn.user, assistants: turn.assistants }
    })
}

export function turnIndexOf(turns: readonly HistoryTurn[], messageId: string): number {
  return turns.findIndex((turn) => turn.id === messageId || turn.assistants.some((assistant) => assistant.id === messageId))
}

export function turnLines(turn: HistoryTurn, hiddenTools: ReadonlySet<string> = NO_HIDDEN_TOOLS): string[] {
  const lines: string[] = turn.user === null ? [] : userLines(turn.user)
  for (const assistant of turn.assistants) lines.push(...assistantLines(assistant, hiddenTools))
  return lines
}

export function formatTime(time: number): string {
  const d = new Date(time)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function parseSince(text: string): Since | null {
  const trimmed = text.trim()
  const ago = /^(\d+)\s*([mhd])$/i.exec(trimmed)
  if (ago !== null) return { kind: 'ago', ms: Number(ago[1]) * unitMs(ago[2].toLowerCase()) }
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return null
  const time = Date.parse(trimmed)
  return Number.isNaN(time) ? null : { kind: 'at', time }
}

export function sinceTime(since: Since, now: number): number {
  return since.kind === 'ago' ? now - since.ms : since.time
}

export function queryTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter((term) => term.length > 0)
}

export function renderSearch(input: SearchInput): string {
  const terms = queryTerms(input.query)
  const hits: HistoryHit[] = []
  let searched = 0
  for (const session of input.sessions) {
    for (const turn of session.turns) {
      if (input.since !== null && turn.time < input.since) continue
      searched += 1
      const lines = turnLines(turn, SEARCH_HIDDEN_TOOLS)
      const hitLine = findHit(lines, terms)
      if (hitLine !== null) hits.push({ label: session.label, turn, lines, hitLine })
    }
  }
  const sinceNote = input.since === null ? '' : `(只算 ${formatTime(input.since)} 之后的)`
  const scope = `${input.sessions.length} 个会话(${input.sessions.map((session) => session.label).join('、')})共 ${searched} 轮${sinceNote}`
  if (hits.length === 0) return `没有命中「${input.query}」:搜了 ${scope}。`
  const ordered = [...hits].sort((a, b) => a.turn.time - b.turn.time)
  const shown = ordered.slice(-HISTORY_SEARCH_MAX_HITS)
  const verdict = shown.length < ordered.length
    ? `命中 ${ordered.length} 轮,下面是最近 ${shown.length} 轮(按时间先后);更早的 ${ordered.length - shown.length} 轮没列出,加词或用 since / thread 缩小范围:`
    : `命中 ${ordered.length} 轮(按时间先后):`
  return [
    `搜「${input.query}」:${scope},${verdict}`,
    ...shown.map((hit) => `\n${renderHit(hit, terms)}`),
    '',
    `要读某一轮的原文:${HISTORY_READ_TOOL} {"fromMessageId":"<消息 id>"},线程里的再加 "thread":"T<n>"。`,
  ].join('\n')
}

export function renderRead(input: ReadInput): string {
  const { turns, start } = input
  if (turns.length === 0) return `${input.label}(会话 ${input.sessionId})还没有可读的轮。`
  const end = Math.min(turns.length, start + input.count)
  const blocks: string[] = []
  let used = 0
  let stoppedByBudget = false
  for (let i = start; i < end; i++) {
    const block = renderTurnBlock(turns[i])
    const bytes = Buffer.byteLength(block, 'utf8')
    if (used + bytes <= HISTORY_READ_BUDGET_BYTES) {
      blocks.push(block)
      used += bytes
      continue
    }
    if (blocks.length === 0) blocks.push(`${clipBytes(block, HISTORY_READ_BUDGET_BYTES)}\n[这一轮共 ${bytes} 字节,太长,只给了前 ${HISTORY_READ_BUDGET_BYTES / 1024}KB]`)
    stoppedByBudget = true
    break
  }
  const next = start + blocks.length
  const range = blocks.length === 1 ? `第 ${start + 1} 轮` : `第 ${start + 1}–${next} 轮`
  const lines = [`${input.label}(会话 ${input.sessionId})共 ${turns.length} 轮,这里是${range}:`, '', blocks.join('\n\n')]
  if (next < turns.length) {
    const resume = JSON.stringify({ ...(input.thread === null ? {} : { thread: input.thread }), fromMessageId: turns[next].id })
    const why = stoppedByBudget ? `到这里约 ${HISTORY_READ_BUDGET_BYTES / 1024}KB,后面的没给` : `后面还有 ${turns.length - next} 轮`
    lines.push('', `[${why};从消息 ${turns[next].id} 起用 ${HISTORY_READ_TOOL} 继续:${HISTORY_READ_TOOL} ${resume}]`)
  }
  return lines.join('\n')
}

function renderTurnBlock(turn: HistoryTurn): string {
  return [`[${formatTime(turn.time)}] ${turn.id}`, ...turnLines(turn)].join('\n')
}

function renderHit(hit: HistoryHit, terms: readonly string[]): string {
  const head = `[${formatTime(hit.turn.time)}] ${hit.label} ${hit.turn.id}: 用户: ${userFirstLine(hit.turn)} → 助手: ${assistantFirstLine(hit.turn)}`
  const context = [hit.hitLine - 1, hit.hitLine, hit.hitLine + 1]
    .filter((index) => index >= 0 && index < hit.lines.length)
    .map((index) => (index === hit.hitLine ? `  > ${snippet(hit.lines[index], terms)}` : `    ${clip(hit.lines[index], CONTEXT_LINE_CHARS)}`).trimEnd())
  return [head, ...context].join('\n')
}

function findHit(lines: readonly string[], terms: readonly string[]): number | null {
  const lowered = lines.map((line) => line.toLowerCase())
  if (!terms.every((term) => lowered.some((line) => line.includes(term)))) return null
  let best = 0
  let bestCount = 0
  for (let i = 0; i < lowered.length; i++) {
    const count = terms.filter((term) => lowered[i].includes(term)).length
    if (count > bestCount) {
      best = i
      bestCount = count
    }
  }
  return best
}

function snippet(line: string, terms: readonly string[]): string {
  const chars = Array.from(line)
  if (chars.length <= HIT_LINE_CHARS) return line
  const lowered = line.toLowerCase()
  const positions = terms.map((term) => lowered.indexOf(term)).filter((index) => index >= 0)
  const first = positions.length === 0 ? 0 : Array.from(line.slice(0, Math.min(...positions))).length
  const start = Math.max(0, Math.min(first - HIT_LEAD_CHARS, chars.length - HIT_LINE_CHARS))
  const end = start + HIT_LINE_CHARS
  return `${start > 0 ? '…' : ''}${chars.slice(start, end).join('')}${end < chars.length ? '…' : ''}`
}

function userFirstLine(turn: HistoryTurn): string {
  if (turn.user === null) return NO_TEXT
  const text = firstLine(textOf(turn.user.content))
  if (text.length > 0) return text
  const attachments = turn.user.attachments.map((attachment) => attachmentLabel(attachment.name)).join(' ')
  return attachments.length > 0 ? clip(attachments, FIRST_LINE_CHARS) : NO_TEXT
}

function assistantFirstLine(turn: HistoryTurn): string {
  for (const assistant of turn.assistants) {
    for (const part of assistant.parts) {
      if (part.kind !== 'text') continue
      const text = firstLine(textOf(part.content))
      if (text.length > 0) return text
    }
  }
  return NO_TEXT
}

function userLines(user: FoldedUserMessage): string[] {
  const speaker = user.source === 'user' ? '用户' : `用户(${user.source})`
  return [...spoken(speaker, textOf(user.content)), ...user.attachments.map((attachment) => attachmentLabel(attachment.name))]
}

function assistantLines(message: FoldedAssistantMessage, hiddenTools: ReadonlySet<string>): string[] {
  const lines = message.parts.flatMap((part) => partLines(part, hiddenTools))
  const ending = endingOf(message)
  return ending === null ? lines : [...lines, ending]
}

function partLines(part: FoldedPart, hiddenTools: ReadonlySet<string>): string[] {
  if (part.kind === 'tool') return hiddenTools.has(part.toolId) ? [] : [`[调用 ${part.toolId} ${clip(JSON.stringify(part.args ?? {}), PREVIEW_CHARS)}]`, toolResultLine(part)]
  if (part.kind === 'image') return ['[图片]']
  return part.kind === 'text' ? spoken('助手', textOf(part.content)) : []
}

function toolResultLine(part: ToolPart): string {
  if (part.result === undefined) return '[结果] (还没有结果)'
  return `${part.ok === false ? '[出错]' : '[结果]'} ${resultPreview(part.result)}`
}

function resultPreview(result: ToolResult): string {
  if ('ref' in result) return blobNote(result.ref.bytes)
  return typeof result.text === 'string' ? clip(oneLine(result.text), PREVIEW_CHARS) : blobNote(result.text.ref.bytes)
}

function endingOf(message: FoldedAssistantMessage): string | null {
  if (message.status === 'streaming') return '(这一轮还在跑)'
  if (message.status === 'failed') return `(失败: ${message.error?.message ?? '没有原因'})`
  if (message.status === 'aborted') return '(被中止)'
  if (message.status === 'rejected') return `(被拒: ${message.rejectedReason ?? '没有原因'})`
  return null
}

function spoken(speaker: string, text: string): string[] {
  const [first, ...rest] = text.split('\n')
  return [`${speaker}: ${first}`, ...rest]
}

function textOf(content: Inline | Ref): string {
  if (typeof content === 'string') return content
  return blobNote('ref' in content ? content.ref.bytes : content.bytes)
}

function blobNote(bytes: number): string {
  return `[长文本 ${bytes} 字节,存在 blob 里,这里读不到]`
}

function attachmentLabel(name: string): string {
  return `[附件 ${name}]`
}

function firstLine(text: string): string {
  const line = text.split('\n').map((part) => part.trim()).find((part) => part.length > 0) ?? ''
  return clip(line, FIRST_LINE_CHARS)
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function clip(text: string, chars: number): string {
  const all = Array.from(text)
  return all.length <= chars ? text : `${all.slice(0, chars - 1).join('')}…`
}

function clipBytes(text: string, bytes: number): string {
  return Buffer.from(text, 'utf8').subarray(0, bytes).toString('utf8').replace(/�+$/, '')
}

function unitMs(unit: string): number {
  if (unit === 'm') return MINUTE_MS
  if (unit === 'h') return HOUR_MS
  return DAY_MS
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}
