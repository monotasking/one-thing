import {
  materializeNode,
  type ProjectionMaterializeOptions,
  type ProjectionNode,
  type SessionProjectionState,
} from '@shared/session/projection'
import { dropSupersededPlaceholders, ledgerClaimedCallIds } from './chat-fold'
import type { ProjectedMessage } from './chat-view-types'
import type { StreamWater, WaterPartView, WaterProgressView } from './stream-water'
import { missingAssistantText } from './missing-assistant-text'
import { perfCount } from '../services/perf'


interface MessageMemo {
  rev: number
  epoch: number
  message: ProjectedMessage
}

const memos = new WeakMap<ProjectionNode, MessageMemo>()

const lists = new WeakMap<SessionProjectionState, ProjectedMessage[]>()

export interface MaterializedChat {
  messages: ProjectedMessage[]
  activeRun?: SessionProjectionState['activeRun']
}

export function materializeChatMessagesCached(
  state: SessionProjectionState,
  options: ProjectionMaterializeOptions,
  blobEpoch: number,
  water?: StreamWater,
): MaterializedChat {
  const next: ProjectedMessage[] = []
  for (const node of state.nodes) {
    if (node.hidden) continue
    next.push(mergeWater(cachedNode(node, options, blobEpoch), water))
  }
  const previous = lists.get(state)
  const messages = previous && sameList(previous, next) ? previous : next
  lists.set(state, messages)
  return { messages, ...(state.activeRun ? { activeRun: state.activeRun } : {}) }
}

function cachedNode(
  node: ProjectionNode,
  options: ProjectionMaterializeOptions,
  epoch: number,
): ProjectedMessage {
  const hit = memos.get(node)
  if (hit && hit.rev === node.rev && hit.epoch === epoch) return hit.message
  const message = materializeNode(node, options) as ProjectedMessage
  const textTurn = latestLedgerTextTurn(node)
  if (textTurn !== undefined) ledgerTextTurns.set(message, textTurn)
  memos.set(node, { rev: node.rev, epoch, message })
  stamps.set(message, `${message.id}@${node.rev}@${epoch}`)
  return message
}

const stamps = new WeakMap<ProjectedMessage, string>()
const ledgerTextTurns = new WeakMap<ProjectedMessage, number>()

export function messageStamp(message: ProjectedMessage): string | undefined {
  return stamps.get(message)
}

function sameList(a: readonly ProjectedMessage[], b: readonly ProjectedMessage[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

export function __countMemoMisses(
  state: SessionProjectionState,
  options: ProjectionMaterializeOptions,
  blobEpoch: number,
): number {
  let misses = 0
  for (const node of state.nodes) {
    if (node.hidden) continue
    const hit = memos.get(node)
    if (!hit || hit.rev !== node.rev || hit.epoch !== blobEpoch) misses += 1
  }
  return misses
}


function mergeWater(message: ProjectedMessage, water?: StreamWater): ProjectedMessage {
  if (!water) return message
  const live = water.parts(message.id)

  const ledger = (message.contentParts ?? []) as Array<{
    type?: string
    content?: string
    partIndex?: number
    turnIndex?: number
  }>
  const byIndex = new Map<number, { type?: string; content?: string; partIndex?: number; turnIndex?: number }>()
  for (const part of ledger) {
    if (part.partIndex !== undefined) byIndex.set(part.partIndex, part)
  }

  const top: WaterPartView[] = []
  const inline: WaterPartView[] = []
  for (const part of live) {
    if (part.kind === 'tool-input') continue
    if (part.kind === 'reasoning' && part.placement === 'top') top.push(part)
    else inline.push(part)
  }

  let parts = ledger
  let changed = false
  for (const part of inline) {
    const seat = byIndex.get(part.partIndex)
    const ledgerLength = seat?.content?.length ?? 0
    if (ledgerLength >= part.length) continue
    const turnIndex = seat?.turnIndex ?? part.turnIndex
    const cell = {
      type: part.kind === 'reasoning' ? 'reasoning' : 'text',
      content: trimToGraphemeBoundary(part.text()),
      ...(turnIndex !== undefined ? { turnIndex } : {}),
      partIndex: part.partIndex,
    }
    if (!changed) { parts = [...ledger]; changed = true }
    if (seat) parts[parts.indexOf(seat)] = cell
    else insertByPartIndex(parts, cell)
  }

  let reasoning = message.reasoning
  for (const part of top) {
    const text = trimToGraphemeBoundary(part.text())
    if (text.length > (reasoning?.length ?? 0)) { reasoning = text; changed = true }
  }

  const missingText = missingAssistantText(message, parts, live, ledgerTextTurns.get(message))
  if (missingText) {
    perfCount('stream.water.fallback', {
      message: message.id,
      turn: missingText.turnIndex,
      reason: live.some(part => part.kind === 'text') ? 'incomplete-text-water' : 'missing-text-water',
    })
    if (!changed) { parts = [...ledger]; changed = true }
    parts.push(missingText)
  }

  const ledgerCallIds = ledgerClaimedCallIds(message)
  const liveTools = water.tools(message.id).filter(tool => !ledgerCallIds.has(tool.id))
  if (liveTools.length > 0) changed = true

  const progress = water.progress(message.id)
  const ledgerCalls = dropSupersededPlaceholders(message.toolCalls ?? [], new Set(liveTools.map(tool => tool.id)))
  const paintedCalls = progress.size > 0 ? applyWaterProgress(ledgerCalls, progress) : ledgerCalls
  if (paintedCalls !== ledgerCalls) changed = true

  if (!changed) return message
  return {
    ...message,
    ...(liveTools.length > 0 || paintedCalls !== ledgerCalls
      ? {
          toolCalls: [
            ...paintedCalls,
            ...liveTools.map(tool => {
              const found = progress.get(tool.id)
              return {
                id: tool.id,
                toolId: tool.toolName,
                toolName: tool.toolName,
                arguments: {},
                status: 'input-streaming',
                timestamp: tool.timestamp,
                streamingArgs: tool.argsText(),
                liveAt: tool.lastDeltaAt,
                ...(found ? { progress: progressValue(found) } : {}),
              }
            }),
          ] as ProjectedMessage['toolCalls'],
        }
      : {}),
    ...(reasoning !== message.reasoning ? { reasoning } : {}),
    contentParts: parts,
    content: parts.filter(part => part.type === 'text').map(part => part.content ?? '').join(''),
  } as ProjectedMessage
}

type MaterializedCall = NonNullable<ProjectedMessage['toolCalls']>[number]

function latestLedgerTextTurn(node?: ProjectionNode): number | undefined {
  if (node?.kind !== 'assistant') return
  let latest: { partIndex: number; turnIndex?: number; requestIndex: number; synthetic?: boolean } | undefined
  for (const part of node.parts.values()) {
    if (part.kind !== 'text' || (!part.text && !part.blob)) continue
    if (!latest || part.partIndex > latest.partIndex) latest = part
  }
  return latest && !latest.synthetic ? latest.turnIndex ?? node.turnByRequest.get(latest.requestIndex) : undefined
}

const LIVE_CALL_STATUSES: ReadonlySet<string> = new Set(['executing', 'input-streaming'])

function progressValue(view: WaterProgressView): MaterializedCall['progress'] {
  return {
    ...(view.message !== undefined ? { message: view.message } : {}),
    ...(view.ratio !== undefined ? { ratio: view.ratio } : {}),
    ...(view.outputTail !== undefined ? { outputTail: view.outputTail } : {}),
  }
}

function applyWaterProgress(
  calls: readonly MaterializedCall[],
  progress: ReadonlyMap<string, WaterProgressView>,
): readonly MaterializedCall[] {
  let next: MaterializedCall[] | undefined
  for (let i = 0; i < calls.length; i += 1) {
    const call = calls[i]
    const found = progress.get(call.id)
    if (!found || !LIVE_CALL_STATUSES.has(call.status)) continue
    if (!next) next = [...calls]
    next[i] = {
      ...call,
      progress: progressValue(found),
      liveAt: Math.max(found.at, call.liveAt ?? 0),
    }
  }
  return next ?? calls
}

function insertByPartIndex(
  parts: Array<{ partIndex?: number }>,
  cell: { partIndex: number },
): void {
  const at = parts.findIndex(part => part.partIndex !== undefined && part.partIndex > cell.partIndex)
  if (at < 0) parts.push(cell)
  else parts.splice(at, 0, cell)
}

const ZERO_WIDTH_JOINER = 0x200d
const VARIATION_SELECTOR_START = 0xfe00
const VARIATION_SELECTOR_END = 0xfe0f

export function trimToGraphemeBoundary(text: string): string {
  const last = text.charCodeAt(text.length - 1)
  if (Number.isNaN(last)) return text
  if (last >= 0xd800 && last <= 0xdbff) return text.slice(0, -1)
  if (last === ZERO_WIDTH_JOINER) return text.slice(0, -1)
  if (last >= VARIATION_SELECTOR_START && last <= VARIATION_SELECTOR_END) return text.slice(0, -1)
  return text
}
