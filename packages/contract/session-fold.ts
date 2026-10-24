import type { Attachment, Inline, Ref } from './shapes.js'
import { DEFAULT_SPACE_ID } from './spaces.js'
import type { TurnBlock } from './stages.js'
import {
  ROOT_BRANCH_ID, extIdOf,
  type NoticeAttachment, type NoticeFrom, type NoticeKind, type PartKind, type PermissionDecision, type RunOutcome, type SealedSessionRecord, type SessionChannel, type SessionKind,
  type SessionOrigin, type ToolResult, type Usage,
} from './session-records.js'

export interface FoldedMeta {
  readonly id: string
  readonly kind: SessionKind
  readonly spaceId: string
  readonly title: string | null
  readonly workdir: string | null
  readonly parentSessionId?: string
  readonly ordinal?: number
  readonly channel?: SessionChannel
  readonly origin?: SessionOrigin
  readonly providerId: string | null
  readonly modelId: string | null
  readonly loadedTools?: readonly string[]
  readonly yolo: boolean
  readonly pinned: boolean
  readonly archived: boolean
  readonly deleted: boolean
  readonly createdAt: number | null
  readonly updatedAt: number | null
  readonly ledgerVersion: number
}

export interface FoldedBranch {
  readonly id: string
  readonly parentBranchId: string | null
  readonly fromMessageId: string | null
  readonly title?: string
}

export type FoldedPart =
  | { readonly kind: 'text' | 'reasoning'; readonly requestIndex: number; readonly content: Inline | Ref; readonly annotations?: Readonly<Record<string, unknown>>; readonly truncated: boolean }
  | { readonly kind: 'image'; readonly requestIndex: number; readonly content: Inline | Ref; readonly annotations?: Readonly<Record<string, unknown>>; readonly truncated: boolean }
  | { readonly kind: 'tool'; readonly requestIndex: number; readonly id: string; readonly toolId: string; readonly args: unknown; readonly startedAt: number; readonly endedAt?: number; readonly status: 'pending' | 'done'; readonly ok?: boolean; readonly result?: ToolResult; readonly decision?: PermissionDecision }

export interface FoldedUserMessage {
  readonly role: 'user'
  readonly id: string
  readonly seq: number
  readonly time: number
  readonly branchId: string
  readonly content: Inline
  readonly attachments: readonly Attachment[]
  readonly source: string
  readonly origin: SessionOrigin
  readonly queuedFor?: string
  readonly steeredInto?: SteeredInto
  readonly deleted: boolean
}

export interface SteeredInto {
  readonly runId: string
  readonly requestIndex: number
}

export type AssistantStatus = 'streaming' | 'completed' | 'failed' | 'aborted' | 'rejected'

export interface FoldedAssistantMessage {
  readonly role: 'assistant'

  readonly id: string
  readonly seq: number
  readonly time: number
  readonly branchId: string
  readonly userMessageId: string
  readonly origin: SessionOrigin
  readonly providerId: string
  readonly modelId: string
  readonly environmentBlocks: readonly TurnBlock[]
  readonly status: AssistantStatus
  readonly parts: readonly FoldedPart[]
  readonly usage: Usage | null
  readonly requests: number
  readonly error: { readonly name: string; readonly message: string } | null
  readonly rejectedReason: string | null
  readonly deleted: boolean
}

export type FoldedMessage = FoldedUserMessage | FoldedAssistantMessage

export interface FoldedPermission {
  readonly requestId: string
  readonly runId: string
  readonly toolCallId: string | null
  readonly title: string
  readonly effects: readonly string[]
  readonly decision: PermissionDecision | null
  readonly by: string | null
  readonly always?: true
}

export interface FoldedNotice {
  readonly id: string
  readonly seq: number
  readonly time: number
  readonly branchId: string
  readonly kind: NoticeKind
  readonly from: NoticeFrom
  readonly text: string
  readonly requestId?: string
  readonly effects?: readonly string[]
  readonly attachments: readonly NoticeAttachment[]
}

export interface FoldedCompaction {
  readonly throughMessageId: string
  readonly summary: Inline
  readonly seq: number
  readonly time: number
}

export interface FoldedSession {
  readonly meta: FoldedMeta
  readonly branches: Readonly<Record<string, FoldedBranch>>
  readonly messages: readonly FoldedMessage[]
  readonly notices: readonly FoldedNotice[]
  readonly permissions: readonly FoldedPermission[]

  readonly compactions: readonly FoldedCompaction[]

  readonly ext: Readonly<Record<string, unknown>>
  readonly lastSeq: number
}

export type ExtFold = (state: unknown, record: SealedSessionRecord) => unknown

export interface FoldOptions {
  readonly extFolds?: Readonly<Record<string, ExtFold>>
}

export function emptyFold(sessionId: string): FoldedSession {
  return {
    meta: {
      id: sessionId, kind: 'chat', spaceId: DEFAULT_SPACE_ID, title: null, workdir: null, providerId: null, modelId: null, yolo: false, pinned: false,
      archived: false, deleted: false, createdAt: null, updatedAt: null, ledgerVersion: 0,
    },
    branches: { [ROOT_BRANCH_ID]: { id: ROOT_BRANCH_ID, parentBranchId: null, fromMessageId: null } },
    messages: [],
    notices: [],
    permissions: [],
    compactions: [],
    ext: {},
    lastSeq: 0,
  }
}

export function foldAll(sessionId: string, records: readonly SealedSessionRecord[], options: FoldOptions = {}): FoldedSession {
  return records.reduce((state, record) => fold(state, record, options), emptyFold(sessionId))
}

export function fold(state: FoldedSession, record: SealedSessionRecord, options: FoldOptions = {}): FoldedSession {
  const next = foldOne(state, record, options)
  return { ...next, lastSeq: record.seq, meta: { ...next.meta, updatedAt: record.time } }
}

function foldOne(state: FoldedSession, record: SealedSessionRecord, options: FoldOptions): FoldedSession {
  switch (record.type) {
    case 'ledger/opened':
      return { ...state, meta: { ...state.meta, ledgerVersion: record.data.version } }
    case 'session/created':
      return { ...state, meta: {
        ...state.meta, kind: record.data.kind, spaceId: record.data.spaceId ?? DEFAULT_SPACE_ID, title: record.data.title ?? null, workdir: record.data.workdir ?? null,
        ...(record.data.parentSessionId === undefined ? {} : { parentSessionId: record.data.parentSessionId }),
        ...(record.data.ordinal === undefined ? {} : { ordinal: record.data.ordinal }),
        ...(record.data.channel === undefined ? {} : { channel: record.data.channel }),
        ...(record.data.origin === undefined ? {} : { origin: record.data.origin }),
        providerId: record.data.providerId ?? null, modelId: record.data.modelId ?? null, createdAt: record.time,
      } }
    case 'session/renamed':
      return { ...state, meta: { ...state.meta, title: record.data.title } }
    case 'session/archived':
      return { ...state, meta: { ...state.meta, archived: record.data.archived } }
    case 'session/deleted':
      return { ...state, meta: { ...state.meta, deleted: true } }
    case 'session/workdir-changed':
      return { ...state, meta: { ...state.meta, workdir: record.data.workdir } }
    case 'session/model-changed':
      return { ...state, meta: { ...state.meta, providerId: record.data.providerId, modelId: record.data.modelId } }
    case 'session/yolo-changed':
      return { ...state, meta: { ...state.meta, yolo: record.data.yolo } }
    case 'session/pinned':
      return { ...state, meta: { ...state.meta, pinned: record.data.pinned } }
    case 'session/compacted':
      return { ...state, compactions: [...state.compactions, { throughMessageId: record.data.throughMessageId, summary: record.data.summary, seq: record.seq, time: record.time }] }
    case 'branch/created':
      return { ...state, branches: { ...state.branches, [record.data.branchId]: {
        id: record.data.branchId, parentBranchId: record.data.parentBranchId, fromMessageId: record.data.fromMessageId,
        ...(record.data.title === undefined ? {} : { title: record.data.title }),
      } } }
    case 'message/user':
      return { ...state, messages: [...state.messages, {
        role: 'user', id: record.data.id, seq: record.seq, time: record.time, branchId: record.data.branchId,
        content: record.data.content, attachments: record.data.attachments, source: record.data.source,
        origin: originOrRoot(record.data.origin, state.meta.id, record.data.id),
        ...(record.data.queuedFor === undefined ? {} : { queuedFor: record.data.queuedFor }),
        deleted: false,
      }] }
    case 'message/deleted':
      return patchMessage(state, record.data.messageId, (m) => ({ ...m, deleted: true }))
    case 'run/start':
      return { ...state, messages: [...state.messages, {
        role: 'assistant', id: record.data.runId, seq: record.seq, time: record.time, branchId: record.data.branchId,
        userMessageId: record.data.userMessageId, origin: originOrRoot(record.data.origin, state.meta.id, record.data.userMessageId), providerId: record.data.providerId, modelId: record.data.modelId, environmentBlocks: record.data.environment.blocks,
        status: 'streaming', parts: [], usage: null, requests: 0, error: null, rejectedReason: null, deleted: false,
      }] }
    case 'run/rejected':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, status: 'rejected', rejectedReason: record.data.reason }))
    case 'run/end':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, status: statusOf(record.data.outcome), error: record.data.error ?? null }))
    case 'run/stage-changed':
      return state
    case 'request/recipe':
      return markSteered(patchAssistant(state, record.data.runId, (m) => ({ ...m, requests: Math.max(m.requests, record.data.requestIndex + 1) })), record.data.runId, record.data.requestIndex)
    case 'request/response':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, requests: Math.max(m.requests, record.data.requestIndex + 1), usage: addUsage(m.usage, record.data.usage) }))
    case 'request/error':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, requests: Math.max(m.requests, record.data.requestIndex + 1), error: { name: record.data.error.name, message: record.data.error.message } }))
    case 'part/end':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, parts: [...m.parts, contentPart(record.data.kind, record.data.requestIndex, record.data.content, record.data.annotations, record.data.truncated === true)] }))
    case 'toolCall/call':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, parts: [...m.parts, { kind: 'tool', requestIndex: record.data.requestIndex, id: record.data.id, toolId: record.data.toolId, args: record.data.args, startedAt: record.time, status: 'pending' }] }))
    case 'toolCall/result':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, parts: m.parts.map((p) => p.kind === 'tool' && p.id === record.data.id
        ? { ...p, endedAt: record.time, status: 'done', ok: record.data.ok, result: record.data.result, ...(record.data.decision === undefined ? {} : { decision: record.data.decision }) }
        : p) }))
    case 'permission/asked':
      return { ...state, permissions: [...state.permissions, { requestId: record.data.requestId, runId: record.data.runId, toolCallId: record.data.toolCallId ?? null, title: record.data.title, effects: record.data.effects, decision: null, by: null }] }
    case 'permission/answered':
      return { ...state, permissions: state.permissions.map((p) => p.requestId === record.data.requestId ? { ...p, decision: record.data.decision, by: record.data.by, ...(record.data.always === true ? { always: true } : {}) } : p) }
    case 'permission/waived':
      return { ...state, permissions: [...state.permissions, { requestId: record.data.requestId, runId: record.data.runId, toolCallId: record.data.toolCallId ?? null, title: record.data.title, effects: record.data.effects, decision: 'allow', by: record.data.by }] }
    case 'notice/posted': {
      const { attachments, ...notice } = record.data
      return { ...state, notices: [...state.notices, { ...notice, seq: record.seq, time: record.time, attachments: attachments ?? [] }] }
    }
    case 'tools/loaded':
      return { ...state, meta: { ...state.meta, loadedTools: [...new Set([...(state.meta.loadedTools ?? []), ...record.data.names])] } }
    default: {
      const extId = extIdOf(record.type)
      if (extId === null) return state
      const extFold = options.extFolds?.[extId]
      const previous = state.ext[extId]
      const nextNode = extFold ? extFold(previous, record) : [...(Array.isArray(previous) ? previous : []), record]
      return { ...state, ext: { ...state.ext, [extId]: nextNode } }
    }
  }
}

export function foldMeta(sessionId: string, records: readonly SealedSessionRecord[]): FoldedMeta {
  return foldAll(sessionId, records).meta
}

export function originOrRoot(origin: SessionOrigin | undefined, sessionId: string, messageId: string): SessionOrigin {
  return origin ?? { sessionId, messageId }
}

function statusOf(outcome: RunOutcome): AssistantStatus {
  return outcome === 'completed' ? 'completed' : outcome === 'aborted' ? 'aborted' : 'failed'
}

function addUsage(a: Usage | null, b: Usage): Usage {
  if (a === null) return b
  const out: { -readonly [K in keyof Usage]: Usage[K] } = { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens }
  const cached = (a.cachedInputTokens ?? 0) + (b.cachedInputTokens ?? 0)
  const reasoning = (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0)
  if (a.cachedInputTokens !== undefined || b.cachedInputTokens !== undefined) out.cachedInputTokens = cached
  if (a.reasoningTokens !== undefined || b.reasoningTokens !== undefined) out.reasoningTokens = reasoning
  return out
}

function contentPart(kind: PartKind, requestIndex: number, content: Inline | Ref, annotations: Readonly<Record<string, unknown>> | undefined, truncated: boolean): FoldedPart {
  const base = annotations === undefined ? { requestIndex, content, truncated } : { requestIndex, content, annotations, truncated }
  return kind === 'image' ? { kind: 'image', ...base } : { kind, ...base }
}

function patchMessage(state: FoldedSession, id: string, patch: (m: FoldedMessage) => FoldedMessage): FoldedSession {
  const index = state.messages.findIndex((m) => m.id === id)
  if (index < 0) return state
  const messages = state.messages.slice()
  messages[index] = patch(messages[index])
  return { ...state, messages }
}

function patchAssistant(state: FoldedSession, runId: string, patch: (m: FoldedAssistantMessage) => FoldedAssistantMessage): FoldedSession {
  return patchMessage(state, runId, (m) => (m.role === 'assistant' ? patch(m) : m))
}

function markSteered(state: FoldedSession, runId: string, requestIndex: number): FoldedSession {
  const at = state.messages.findIndex((m) => m.id === runId)
  const run = state.messages[at]
  if (run === undefined || run.role !== 'assistant') return state
  let messages: FoldedMessage[] | null = null
  for (let i = at + 1; i < state.messages.length; i++) {
    const m = state.messages[i]
    if (m.role !== 'user' || m.branchId !== run.branchId || m.queuedFor !== undefined || m.steeredInto !== undefined || m.id === run.userMessageId) continue
    messages ??= state.messages.slice()
    messages[i] = { ...m, steeredInto: { runId, requestIndex } }
  }
  return messages === null ? state : { ...state, messages }
}
