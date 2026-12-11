import type { PresentedResource } from '@shared/events/session-commands'
import type { ProjectedMessage } from './chat-view-types'
import { displayTextOfParts } from '../references/segment'
import type { ResolvedSegment } from '../references/segment'
import '../references'



export function ledgerClaimedCallIds(message: ProjectedMessage | undefined): Set<string> {
  const ids = new Set<string>()
  for (const call of message?.toolCalls ?? []) {
    if (call.status !== 'input-streaming') ids.add(call.id)
  }
  return ids
}

export function dropSupersededPlaceholders<T extends { id: string; status: string }>(
  calls: readonly T[],
  liveIds: ReadonlySet<string>,
): readonly T[] {
  if (liveIds.size === 0) return calls
  const kept = calls.filter((call) => !(call.status === 'input-streaming' && liveIds.has(call.id)))
  return kept.length === calls.length ? calls : kept
}


export interface TailSegment {
  kind: 'text' | 'reasoning'
  text: string
  turnIndex?: number
}

export interface TailToolCall {
  id: string
  toolName: string
  timestamp: number
  argsText: string
  lastDeltaAt: number
}

export type ToolProgress = NonNullable<ProjectedCall['progress']>

export interface TailToolProgress {
  value: ToolProgress
  at: number
}

export interface Tail {
  messageId: string
  segments: TailSegment[]
  reasoningTop: string
  tools: TailToolCall[]
  progress: Record<string, TailToolProgress>
}

export function feedTail(
  current: Tail | undefined,
  messageId: string,
  kind: 'text' | 'reasoning',
  text: string,
  placement?: 'top' | 'inline',
  messageHasContent?: boolean,
  turnIndex?: number,
): Tail | undefined {
  if (!messageId || !text) return current
  const tail = openTail(current, messageId)

  if (kind === 'reasoning') {
    const resolved = placement ?? (messageHasContent ? 'inline' : 'top')
    if (resolved === 'top') return { ...tail, reasoningTop: tail.reasoningTop + text }
  }

  const last = tail.segments[tail.segments.length - 1]
  if (last?.kind === kind && last.turnIndex === turnIndex) {
    tail.segments[tail.segments.length - 1] = { ...last, text: last.text + text }
  } else {
    tail.segments.push({ kind, text, ...(turnIndex !== undefined ? { turnIndex } : {}) })
  }
  return tail
}

export function tailTextLength(tail: Tail | undefined): number {
  if (!tail) return 0
  let total = 0
  for (const segment of tail.segments) if (segment.kind === 'text') total += segment.text.length
  return total
}

function openTail(current: Tail | undefined, messageId: string): Tail {
  return current?.messageId === messageId
    ? { ...current, segments: [...current.segments], tools: [...current.tools] }
    : { messageId, segments: [], reasoningTop: '', tools: [], progress: {} }
}

export function startTailTool(
  current: Tail | undefined,
  messageId: string,
  toolCallId: string,
  toolName: string,
  timestamp: number,
  at: number = Date.now(),
): Tail | undefined {
  if (!messageId || !toolCallId) return current
  const tail = openTail(current, messageId)
  if (tail.tools.some((tool) => tool.id === toolCallId)) return tail
  tail.tools.push({ id: toolCallId, toolName, timestamp, argsText: '', lastDeltaAt: at })
  return tail
}

export function feedTailToolArgs(
  current: Tail | undefined,
  messageId: string,
  toolCallId: string,
  argsTextDelta: string,
  at: number = Date.now(),
): Tail | undefined {
  if (!current || current.messageId !== messageId || !argsTextDelta) return current
  const index = current.tools.findIndex((tool) => tool.id === toolCallId)
  if (index < 0) return current
  const tools = [...current.tools]
  tools[index] = {
    ...tools[index],
    argsText: tools[index].argsText + argsTextDelta,
    lastDeltaAt: at,
  }
  return { ...current, tools }
}

export function applyToolProgress(
  current: Tail | undefined,
  messageId: string,
  toolCallId: string,
  progress: ToolProgress,
  at: number = Date.now(),
): Tail | undefined {
  if (!messageId || !toolCallId) return current
  const tail = openTail(current, messageId)
  const index = tail.tools.findIndex((tool) => tool.id === toolCallId)
  return {
    ...tail,
    progress: { ...tail.progress, [toolCallId]: { value: progress, at } },
    tools: index < 0
      ? tail.tools
      : tail.tools.map((tool, i) => (i === index ? { ...tool, lastDeltaAt: at } : tool)),
  }
}


export interface FoldLens {
  content: number
  reasoningTop: number
  reasoningInline: number
  contentPlaceable?: boolean
  ledgerToolCallIds?: ReadonlySet<string>
}

export interface HandOver {
  tail: Tail | undefined
  taken: FoldLens
}

export function handOverToLedger(tail: Tail | undefined, covered: FoldLens, capacity: FoldLens): HandOver {
  const credit = {
    text: capacity.contentPlaceable === false ? 0 : Math.max(0, capacity.content - covered.content),
    reasoningTop: Math.max(0, capacity.reasoningTop - covered.reasoningTop),
    reasoningInline: Math.max(0, capacity.reasoningInline - covered.reasoningInline),
  }
  const taken: FoldLens = { content: 0, reasoningTop: 0, reasoningInline: 0 }
  if (!tail) return { tail: undefined, taken }

  let reasoningTop = tail.reasoningTop
  let stopped = false
  if (reasoningTop) {
    const cut = Math.min(credit.reasoningTop, reasoningTop.length)
    taken.reasoningTop = cut
    reasoningTop = reasoningTop.slice(cut)
    if (reasoningTop) stopped = true
  }

  const segments: TailSegment[] = []
  for (const segment of tail.segments) {
    if (stopped) {
      segments.push(segment)
      continue
    }
    const isText = segment.kind === 'text'
    const left = isText ? credit.text - taken.content : credit.reasoningInline - taken.reasoningInline
    const cut = Math.min(Math.max(0, left), segment.text.length)
    if (isText) taken.content += cut
    else taken.reasoningInline += cut
    if (cut < segment.text.length) {
      stopped = true
      segments.push({ ...segment, text: segment.text.slice(cut) })
    }
  }

  const ledgerIds = capacity.ledgerToolCallIds
  const tools = ledgerIds ? tail.tools.filter((tool) => !ledgerIds.has(tool.id)) : tail.tools

  const progress = tail.progress
  const hasProgress = Object.keys(progress).length > 0
  if (segments.length === 0 && !reasoningTop && tools.length === 0 && !hasProgress) {
    return { tail: undefined, taken }
  }
  return { tail: { messageId: tail.messageId, segments, reasoningTop, tools, progress }, taken }
}

type AnyPart = { type?: string; content?: string; turnIndex?: number }

export function appendTail(
  messages: readonly ProjectedMessage[],
  tail: Tail | undefined,
  contentCoverage?: number,
): ProjectedMessage[] {
  const list = [...messages]
  const index = tailHostIndex(list, tail)
  if (index < 0) return list

  const message = list[index]
  const ledgerParts = (message.contentParts ?? []) as AnyPart[]
  const parts = [...ledgerParts]

  let coveredByParts = 0
  for (const part of ledgerParts) {
    if (part.type === 'text') coveredByParts += part.content?.length ?? 0
  }
  const content = message.content ?? ''
  const limit = tail === undefined || contentCoverage === undefined
    ? content.length
    : Math.max(0, contentCoverage)
  const pending = content.slice(coveredByParts, Math.max(coveredByParts, limit))

  const ledgerDrawn = Math.max(coveredByParts, Math.min(content.length, limit))
  const tailStart = tail === undefined || contentCoverage === undefined
    ? ledgerDrawn
    : Math.max(0, contentCoverage)
  let overlap = Math.max(0, ledgerDrawn - tailStart)
  const pendingTurn = ledgerParts.length > 0 ? tail?.segments[0]?.turnIndex : undefined
  if (pending) {
    parts.push({
      type: 'text',
      content: pending,
      ...(pendingTurn !== undefined ? { turnIndex: pendingTurn } : {}),
    })
  }

  const drawn: TailSegment[] = []
  for (const segment of tail?.segments ?? []) {
    let text = segment.text
    if (segment.kind === 'text' && overlap > 0) {
      const cut = Math.min(overlap, text.length)
      overlap -= cut
      text = text.slice(cut)
    }
    if (!text) continue
    drawn.push({ ...segment, text })
    const last = parts[parts.length - 1]
    if (last?.type === segment.kind && last.turnIndex === segment.turnIndex) {
      parts[parts.length - 1] = { ...last, content: `${last.content ?? ''}${text}` }
    } else {
      parts.push({
        type: segment.kind,
        content: text,
        ...(segment.turnIndex !== undefined ? { turnIndex: segment.turnIndex } : {}),
      })
    }
  }

  const tailText = drawn
    .filter((segment) => segment.kind === 'text')
    .map((segment) => segment.text)
    .join('')

  const claimedIds = ledgerClaimedCallIds(message)
  const liveCalls = (tail?.tools ?? []).filter((tool) => !claimedIds.has(tool.id))

  const progressMap = tail?.progress
  const ledgerCalls = dropSupersededPlaceholders(
    message.toolCalls ?? [],
    new Set(liveCalls.map((tool) => tool.id)),
  )
  const paintedCalls = progressMap && Object.keys(progressMap).length > 0
    ? applyProgressToCalls(ledgerCalls, progressMap)
    : ledgerCalls

  if (
    !pending
    && drawn.length === 0
    && !tail?.reasoningTop
    && liveCalls.length === 0
    && paintedCalls === ledgerCalls
  ) return list

  const tailCalls = liveCalls.map((tool) => liveToolCall(tool, progressMap?.[tool.id]))

  list[index] = {
    ...message,
    content: `${content}${tailText}`,
    ...(tail?.reasoningTop
      ? { reasoning: `${message.reasoning ?? ''}${tail.reasoningTop}` }
      : {}),
    contentParts: parts,
    ...(tailCalls.length > 0 || paintedCalls !== ledgerCalls
      ? { toolCalls: [...paintedCalls, ...tailCalls] }
      : {}),
  } as ProjectedMessage
  return list
}

function applyProgressToCalls(
  calls: readonly ProjectedCall[],
  progress: Record<string, TailToolProgress>,
): readonly ProjectedCall[] {
  let next: ProjectedCall[] | undefined
  for (let i = 0; i < calls.length; i += 1) {
    const call = calls[i]
    const found = progress[call.id]
    if (!found || !LIVE_CALL_STATUSES.has(call.status)) continue
    if (!next) next = [...calls]
    next[i] = { ...call, progress: found.value, liveAt: Math.max(found.at, call.liveAt ?? 0) }
  }
  return next ?? calls
}

const LIVE_CALL_STATUSES: ReadonlySet<string> = new Set(['executing', 'input-streaming'])

function tailHostIndex(list: readonly ProjectedMessage[], tail: Tail | undefined): number {
  if (tail) return list.findIndex((message) => message.id === tail.messageId)
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if ((list[i] as { isStreaming?: boolean }).isStreaming) return i
  }
  return -1
}

type ProjectedCall = NonNullable<ProjectedMessage['toolCalls']>[number]

function liveToolCall(tool: TailToolCall, progress?: TailToolProgress): ProjectedCall {
  return {
    id: tool.id,
    toolId: tool.toolName,
    toolName: tool.toolName,
    arguments: {},
    status: 'input-streaming',
    timestamp: tool.timestamp,
    streamingArgs: tool.argsText,
    liveAt: tool.lastDeltaAt,
    ...(progress ? { progress: progress.value } : {}),
  } as ProjectedCall
}


export interface PendingSend {
  id: string
  kind: 'pending'
  messageId?: string
  text: string
  segments?: readonly ResolvedSegment[]
  attachments: number
  files?: readonly File[]
  presented?: readonly PresentedResource[]
  status: 'sending' | 'failed'
  error?: string
  seenUserIds: readonly string[]
}

export interface LocalNotice {
  id: string
  kind: 'notice'
  notice: 'ask-rejected'
}

export type OverlayEntry = PendingSend | LocalNotice

function displayTextOf(message: ProjectedMessage): string {
  const parts = message.contentParts
  if (parts && parts.length > 0) return displayTextOfParts(parts)
  return message.content
}

export function reconcileOverlay(
  entries: readonly OverlayEntry[],
  messages: readonly ProjectedMessage[],
): OverlayEntry[] {
  if (entries.length === 0) return []
  const claimed = new Set<string>()
  return entries.filter((entry) => {
    if (entry.kind !== 'pending' || entry.status !== 'sending') return true
    const seen = new Set(entry.seenUserIds)
    const free = (message: ProjectedMessage) =>
      message.role === 'user' && !seen.has(message.id) && !claimed.has(message.id)
    const hit =
      (entry.messageId !== undefined
        ? messages.find((message) => message.id === entry.messageId && free(message))
        : undefined)
      ?? (entry.files?.length
        ? undefined
        : messages.find((message) => free(message) && displayTextOf(message) === entry.text))
    if (!hit) return true
    claimed.add(hit.id)
    return false
  })
}

export function userMessageIds(messages: readonly ProjectedMessage[]): string[] {
  return messages.filter((message) => message.role === 'user').map((message) => message.id)
}
