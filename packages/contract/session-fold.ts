/**
 * 折账:把会话账本的记录折成「折出来的会话」。只有这一只归约器 `fold(state, record)`,全量折 = 对整本账
 * `reduce`,增量折 = 对新来的一条调一次;后端与壳用的是同一份。状态是不可变的:每次返回新对象,旧对象不动
 * (不会很贵:流式块不落账,一轮只有十来条记录)。
 *
 * 交出:`FoldedSession` 一族类型、`emptyFold`、`fold`、`foldAll`、`foldMeta`(只折元数据,给会话列表索引用)、
 * `ExtFold`(扩展交来的自己记录的折法)。
 * 依赖:只引自己。
 *
 * 它不负责模型看到的历史:那是 `ModelView` 的事(分支、压缩切片、隐藏、替换都在那边)。
 */
import type { Inline, Ref } from './shapes.js'
import {
  ROOT_BRANCH_ID, extIdOf,
  type PartKind, type PermissionDecision, type RunOutcome, type SealedSessionRecord, type SessionKind, type ToolResult, type Usage,
} from './session-records.js'

// ── 折出来的形状 ──

export interface FoldedMeta {
  readonly id: string
  readonly kind: SessionKind
  readonly title: string | null
  readonly workdir: string | null
  readonly providerId: string | null
  readonly modelId: string | null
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
}

export type FoldedPart =
  | { readonly kind: 'text' | 'reasoning'; readonly content: Inline | Ref; readonly annotations?: Readonly<Record<string, unknown>>; readonly truncated: boolean }
  | { readonly kind: 'image'; readonly content: Inline | Ref; readonly annotations?: Readonly<Record<string, unknown>>; readonly truncated: boolean }
  | { readonly kind: 'tool'; readonly id: string; readonly toolId: string; readonly args: unknown; readonly status: 'pending' | 'done'; readonly ok?: boolean; readonly result?: ToolResult; readonly decision?: PermissionDecision }

export interface FoldedUserMessage {
  readonly role: 'user'
  readonly id: string
  readonly seq: number
  readonly time: number
  readonly branchId: string
  readonly content: Inline
  readonly attachments: readonly Ref[]
  readonly source: string
  readonly deleted: boolean
  /** 这条消息发出的那轮带了哪些上下文块(`context/turn-update`)。 */
  readonly turnContext: { readonly set: Readonly<Record<string, Inline>>; readonly removed: readonly string[] } | null
}

export type AssistantStatus = 'streaming' | 'completed' | 'failed' | 'aborted' | 'rejected'

export interface FoldedAssistantMessage {
  readonly role: 'assistant'
  /** = runId */
  readonly id: string
  readonly seq: number
  readonly time: number
  readonly branchId: string
  readonly userMessageId: string
  readonly providerId: string
  readonly modelId: string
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
}

export interface FoldedSession {
  readonly meta: FoldedMeta
  readonly branches: Readonly<Record<string, FoldedBranch>>
  readonly messages: readonly FoldedMessage[]
  readonly permissions: readonly FoldedPermission[]
  /** 最近一次压缩:模型只看 `throughMessageId` 之后的历史;界面不受影响。 */
  readonly compacted: { readonly throughMessageId: string; readonly summary: Inline; readonly seq: number } | null
  /** 扩展自己的节点,核心不看内容。 */
  readonly ext: Readonly<Record<string, unknown>>
  readonly lastSeq: number
}

/** 扩展交来的折法:`ext/<id>/*` 的记录怎么折进 `session.ext[id]`。没登记的扩展的记录原样堆成数组。 */
export type ExtFold = (state: unknown, record: SealedSessionRecord) => unknown

export interface FoldOptions {
  readonly extFolds?: Readonly<Record<string, ExtFold>>
}

// ── 空状态 ──

export function emptyFold(sessionId: string): FoldedSession {
  return {
    meta: {
      id: sessionId, kind: 'chat', title: null, workdir: null, providerId: null, modelId: null,
      archived: false, deleted: false, createdAt: null, updatedAt: null, ledgerVersion: 0,
    },
    branches: { [ROOT_BRANCH_ID]: { id: ROOT_BRANCH_ID, parentBranchId: null, fromMessageId: null } },
    messages: [],
    permissions: [],
    compacted: null,
    ext: {},
    lastSeq: 0,
  }
}

// ── 归约器 ──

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
      return { ...state, meta: { ...state.meta, kind: record.data.kind, title: record.data.title ?? null, workdir: record.data.workdir ?? null, providerId: record.data.providerId ?? null, modelId: record.data.modelId ?? null, createdAt: record.time } }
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
    case 'session/compacted':
      return { ...state, compacted: { throughMessageId: record.data.throughMessageId, summary: record.data.summary, seq: record.seq } }
    case 'branch/created':
      return { ...state, branches: { ...state.branches, [record.data.branchId]: { id: record.data.branchId, parentBranchId: record.data.parentBranchId, fromMessageId: record.data.fromMessageId } } }
    case 'message/user':
      return { ...state, messages: [...state.messages, {
        role: 'user', id: record.data.id, seq: record.seq, time: record.time, branchId: record.data.branchId,
        content: record.data.content, attachments: record.data.attachments, source: record.data.source, deleted: false, turnContext: null,
      }] }
    case 'message/deleted':
      return patchMessage(state, record.data.messageId, (m) => ({ ...m, deleted: true }))
    case 'run/start':
      return { ...state, messages: [...state.messages, {
        role: 'assistant', id: record.data.runId, seq: record.seq, time: record.time, branchId: record.data.branchId,
        userMessageId: record.data.userMessageId, providerId: record.data.providerId, modelId: record.data.modelId,
        status: 'streaming', parts: [], usage: null, requests: 0, error: null, rejectedReason: null, deleted: false,
      }] }
    case 'run/rejected':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, status: 'rejected', rejectedReason: record.data.reason }))
    case 'run/end':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, status: statusOf(record.data.outcome), error: record.data.error ?? null }))
    case 'run/stage-changed':
      return state // 审计记录,折出来的会话不展示;轨迹面板直接读账本
    case 'request/recipe':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, requests: Math.max(m.requests, record.data.requestIndex + 1) }))
    case 'request/response':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, requests: Math.max(m.requests, record.data.requestIndex + 1), usage: addUsage(m.usage, record.data.usage) }))
    case 'request/error':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, requests: Math.max(m.requests, record.data.requestIndex + 1), error: { name: record.data.error.name, message: record.data.error.message } }))
    case 'part/end':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, parts: [...m.parts, contentPart(record.data.kind, record.data.content, record.data.annotations, record.data.truncated === true)] }))
    case 'toolCall/call':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, parts: [...m.parts, { kind: 'tool', id: record.data.id, toolId: record.data.toolId, args: record.data.args, status: 'pending' }] }))
    case 'toolCall/result':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, parts: m.parts.map((p) => p.kind === 'tool' && p.id === record.data.id
        ? { ...p, status: 'done', ok: record.data.ok, result: record.data.result, ...(record.data.decision === undefined ? {} : { decision: record.data.decision }) }
        : p) }))
    case 'permission/asked':
      return { ...state, permissions: [...state.permissions, { requestId: record.data.requestId, runId: record.data.runId, toolCallId: record.data.toolCallId ?? null, title: record.data.title, effects: record.data.effects, decision: null, by: null }] }
    case 'permission/answered':
      return { ...state, permissions: state.permissions.map((p) => p.requestId === record.data.requestId ? { ...p, decision: record.data.decision, by: record.data.by } : p) }
    case 'context/turn-update':
      return patchMessage(state, record.data.messageId, (m) => m.role === 'user' ? { ...m, turnContext: { set: record.data.set, removed: record.data.removed } } : m)
    default: {
      const extId = extIdOf(record.type)
      if (extId === null) return state // 未知类型跳过:向前兼容的铁律
      const extFold = options.extFolds?.[extId]
      const previous = state.ext[extId]
      const nextNode = extFold ? extFold(previous, record) : [...(Array.isArray(previous) ? previous : []), record]
      return { ...state, ext: { ...state.ext, [extId]: nextNode } }
    }
  }
}

// ── 只要元数据(会话列表索引重扫用):就是整本折一遍取 meta,不另写规则 ──

export function foldMeta(sessionId: string, records: readonly SealedSessionRecord[]): FoldedMeta {
  return foldAll(sessionId, records).meta
}

// ── 小件 ──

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

function contentPart(kind: PartKind, content: Inline | Ref, annotations: Readonly<Record<string, unknown>> | undefined, truncated: boolean): FoldedPart {
  const base = annotations === undefined ? { content, truncated } : { content, annotations, truncated }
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
