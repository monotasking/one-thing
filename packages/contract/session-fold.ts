import type { Attachment, Inline, Ref } from './shapes.js'
import { DEFAULT_SPACE_ID } from './spaces.js'
import type { TurnBlock } from './stages.js'
import {
  ROOT_BRANCH_ID, extIdOf,
  type BranchCreated, type HandleOpened, type NoticeAttachment, type NoticeFrom, type NoticeKind, type PartKind, type PermissionDecision, type RequestFinish, type RunOutcome, type SealedSessionRecord, type SessionChannel, type SessionCreated, type SessionKind,
  type SessionOrigin, type SettingBy, type ToolResult, type Usage,
  type ModelSwap,
} from './session-records.js'

export interface FoldedSetting {
  readonly value: unknown
  readonly by: SettingBy
}

export type FoldedSettings = Readonly<Record<string, FoldedSetting>>

export interface FoldedMeta {
  readonly id: string
  readonly kind: SessionKind
  readonly spaceId: string
  readonly title: string | null
  readonly parentSessionId?: string
  readonly ordinal?: number
  readonly channel?: SessionChannel
  readonly origin?: SessionOrigin
  readonly settings: FoldedSettings
  readonly loadedTools?: readonly string[]
  readonly exit?: FoldedExit
  readonly pinned: boolean
  readonly archived: boolean
  readonly deleted: boolean
  readonly createdAt: number | null
  /**
   * **账本最后一条记录的时间**。它回答「这条会话的账本最近被写过」,
   * **不回答「人最近在这儿说了话」** —— 后者是 `lastUserMessageAt`。
   */
  readonly updatedAt: number | null
  /**
   * **最后一次「用户发消息」的时间**(2026-10-27,用户拍板用它做列表排序)。
   *
   * 存在的理由是 `updatedAt` 的语义太宽:它被账本里**任何**一条记录推高 ——
   * `run/start`、`permission/asked`、`session/renamed`、甚至 YOLO 自动放行工具时那条
   * `permission/waived`。用户在两条会话之间来回干活时,屏幕上是列表**一直上下跳**:
   * 他没有在 A 里说话,A 却因为「工具被放行了一次」顶到了最上面。
   *
   * 缺席(`undefined`)= 改造之前落盘的索引行,读作 `null`;`null` = 这条会话还没有
   * 用户消息(新建还没开口),排序时按 `createdAt` 兜底。
   */
  readonly lastUserMessageAt?: number | null
  readonly ledgerVersion: number
}

export interface FoldedExit {
  readonly ok: boolean
  readonly summary: string
  readonly by: 'agent' | 'user'
  readonly time: number
}

export interface FoldedBranch {
  readonly id: string
  readonly parentBranchId: string | null
  readonly fromMessageId: string | null
  readonly title?: string
  readonly aside?: true
}

export type FoldedPart =
  | { readonly kind: 'text' | 'reasoning'; readonly requestIndex: number; readonly content: Inline | Ref; readonly annotations?: Readonly<Record<string, unknown>>; readonly truncated: boolean }
  | { readonly kind: 'image'; readonly requestIndex: number; readonly content: Inline | Ref; readonly annotations?: Readonly<Record<string, unknown>>; readonly truncated: boolean }
  | { readonly kind: 'tool'; readonly requestIndex: number; readonly id: string; readonly toolId: string; readonly args: unknown; readonly ranBy?: string; readonly startedAt: number; readonly endedAt?: number; readonly status: 'pending' | 'done'; readonly ok?: boolean; readonly result?: ToolResult; readonly decision?: PermissionDecision }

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
  readonly hops?: number
  readonly held?: true
  readonly deleted: boolean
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
  readonly modelSwap?: ModelSwap
  readonly withoutExtensions?: readonly string[]
  readonly environmentBlocks: readonly TurnBlock[]
  readonly environmentTurn?: readonly TurnBlock[]
  readonly status: AssistantStatus
  readonly parts: readonly FoldedPart[]
  readonly usage: Usage | null
  readonly finish?: RequestFinish
  readonly requests: number
  readonly readThrough: readonly number[]
  readonly error: { readonly name: string; readonly message: string; readonly time?: number } | null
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
  readonly time: number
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
  readonly currentBranchId: string
  readonly messages: readonly FoldedMessage[]
  readonly notices: readonly FoldedNotice[]
  readonly permissions: readonly FoldedPermission[]

  readonly compactions: readonly FoldedCompaction[]
  readonly handles: Readonly<Record<string, FoldedHandle>>
  readonly readThrough: Readonly<Record<string, number>>

  readonly ext: Readonly<Record<string, unknown>>
  readonly lastSeq: number
}

export type FoldedHandle = HandleOpened['data'] & { readonly openedAt: number }

export type ExtFold = (state: unknown, record: SealedSessionRecord) => unknown

export interface FoldOptions {
  readonly extFolds?: Readonly<Record<string, ExtFold>>
}

export function emptyFold(sessionId: string): FoldedSession {
  return {
    meta: {
      id: sessionId, kind: 'chat', spaceId: DEFAULT_SPACE_ID, title: null, settings: {}, pinned: false,
      archived: false, deleted: false, createdAt: null, updatedAt: null, lastUserMessageAt: null, ledgerVersion: 0,
    },
    branches: { [ROOT_BRANCH_ID]: { id: ROOT_BRANCH_ID, parentBranchId: null, fromMessageId: null } },
    currentBranchId: ROOT_BRANCH_ID,
    messages: [],
    notices: [],
    permissions: [],
    compactions: [],
    handles: {},
    readThrough: {},
    ext: {},
    lastSeq: 0,
  }
}

export function foldAll(sessionId: string, records: readonly SealedSessionRecord[], options: FoldOptions = {}): FoldedSession {
  return records.reduce((state, record) => fold(state, record, options), emptyFold(sessionId))
}

export function fold(state: FoldedSession, record: SealedSessionRecord, options: FoldOptions = {}): FoldedSession {
  const next = foldOne(state, record, options)
  const meta = { ...next.meta, updatedAt: record.time }
  /*
   * **只有「用户发消息」才推进排序用的那一格**(2026-10-27)。`updatedAt` 照旧记
   * 「账本最后被写」的时刻(它在别处有用,比如诊断),但列表排序读的是这一格。
   */
  if (record.type === 'message/user') meta.lastUserMessageAt = record.time
  return { ...next, lastSeq: record.seq, meta: record.type === 'message/user' ? withoutExit(meta) : meta }
}

function withoutExit(meta: FoldedMeta): FoldedMeta {
  if (meta.exit === undefined) return meta
  const { exit: _exit, ...rest } = meta
  return rest
}

function withSettings(state: FoldedSession, set: Readonly<Record<string, unknown>>, clear: readonly string[], by: SettingBy): FoldedSession {
  const kept = Object.entries(state.meta.settings).filter(([key]) => !clear.includes(key))
  const written = Object.entries(set).map(([key, value]) => [key, { value, by }] as const)
  return { ...state, meta: { ...state.meta, settings: Object.fromEntries([...kept, ...written]) } }
}

function withKindOfWorkdir(state: FoldedSession): FoldedSession {
  return state.meta.kind === 'chat' && ownWorkdir(state.meta) !== null ? { ...state, meta: { ...state.meta, kind: 'coding' } } : state
}

function createdSettings(created: SessionCreated['data']): FoldedSettings {
  return {
    ...(created.workdir === undefined ? {} : { workdir: { value: created.workdir, by: 'user' } }),
    ...(created.providerId === undefined && created.modelId === undefined ? {} : { model: { value: { providerId: created.providerId ?? null, modelId: created.modelId ?? null }, by: 'user' } }),
  }
}

export function ownSettings(meta: Pick<FoldedMeta, 'settings'>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(meta.settings).map(([key, { value }]) => [key, value]))
}

export function ownWorkdir(meta: Pick<FoldedMeta, 'settings'>): string | null {
  const value = meta.settings.workdir?.value
  return typeof value === 'string' ? value : null
}

export function ownYolo(meta: Pick<FoldedMeta, 'settings'>): boolean {
  return meta.settings.yolo?.value === true
}

export function ownModel(meta: Pick<FoldedMeta, 'settings'>): { readonly providerId: string | null; readonly modelId: string | null } {
  const value = meta.settings.model?.value as { readonly providerId?: string | null; readonly modelId?: string | null } | undefined
  return { providerId: value?.providerId ?? null, modelId: value?.modelId ?? null }
}

function foldOne(state: FoldedSession, record: SealedSessionRecord, options: FoldOptions): FoldedSession {
  switch (record.type) {
    case 'ledger/opened':
      return { ...state, meta: { ...state.meta, ledgerVersion: record.data.version } }
    case 'session/created':
      return { ...state, meta: {
        ...state.meta, kind: record.data.kind, spaceId: record.data.spaceId ?? DEFAULT_SPACE_ID, title: record.data.title ?? null, settings: createdSettings(record.data),
        ...(record.data.parentSessionId === undefined ? {} : { parentSessionId: record.data.parentSessionId }),
        ...(record.data.ordinal === undefined ? {} : { ordinal: record.data.ordinal }),
        ...(record.data.channel === undefined ? {} : { channel: record.data.channel }),
        ...(record.data.origin === undefined ? {} : { origin: record.data.origin }),
        createdAt: record.time,
      } }
    case 'session/renamed':
      return { ...state, meta: { ...state.meta, title: record.data.title } }
    case 'session/archived':
      return { ...state, meta: { ...state.meta, archived: record.data.archived } }
    case 'session/deleted':
      return { ...state, meta: { ...state.meta, deleted: true } }
    case 'session/workdir-changed':
      return withSettings(state, record.data.workdir === null ? {} : { workdir: record.data.workdir }, record.data.workdir === null ? ['workdir'] : [], 'user')
    case 'session/model-changed':
      return withSettings(state, { model: { providerId: record.data.providerId, modelId: record.data.modelId } }, [], 'user')
    case 'session/yolo-changed':
      return withSettings(state, { yolo: record.data.yolo }, [], 'user')
    case 'session/configured':
      return withKindOfWorkdir(withSettings(state, record.data.set ?? {}, record.data.clear ?? [], record.data.by))
    case 'session/pinned':
      return { ...state, meta: { ...state.meta, pinned: record.data.pinned } }
    case 'session/exited':
      return { ...state, meta: { ...state.meta, exit: { ok: record.data.ok, summary: record.data.summary, by: record.data.by, time: record.time } } }
    case 'session/reopened':
      return { ...state, meta: withoutExit(state.meta) }
    case 'session/compacted':
      return { ...state, compactions: [...state.compactions, { throughMessageId: record.data.throughMessageId, summary: record.data.summary, seq: record.seq, time: record.time }] }
    case 'branch/created': {
      const created = { ...state, branches: { ...state.branches, [record.data.branchId]: {
        id: record.data.branchId, parentBranchId: record.data.parentBranchId, fromMessageId: record.data.fromMessageId,
        ...(record.data.title === undefined ? {} : { title: record.data.title }),
        aside: true as const,
      } } }
      return becomesCurrent(record.data) ? withCurrent(created, record.data.branchId) : created
    }
    case 'branch/restored':
      return withCurrent(state, record.data.branchId)
    case 'message/user':
      return { ...(record.data.source === 'user' ? withCurrent(state, record.data.branchId) : state), messages: [...state.messages, {
        role: 'user', id: record.data.id, seq: record.seq, time: record.time, branchId: record.data.branchId,
        content: record.data.content, attachments: record.data.attachments, source: record.data.source,
        origin: originOrRoot(record.data.origin, state.meta.id, record.data.id),
        ...(record.data.queuedFor === undefined ? {} : { queuedFor: record.data.queuedFor }),
        ...(record.data.hops === undefined ? {} : { hops: record.data.hops }),
        ...(record.data.held === undefined ? {} : { held: record.data.held }),
        deleted: false,
      }] }
    case 'message/deleted':
      return patchMessage(state, record.data.messageId, (m) => ({ ...m, deleted: true }))
    case 'run/start':
      return { ...state, messages: [...state.messages, {
        role: 'assistant', id: record.data.runId, seq: record.seq, time: record.time, branchId: record.data.branchId,
        userMessageId: record.data.userMessageId, origin: originOrRoot(record.data.origin, state.meta.id, record.data.userMessageId), providerId: record.data.providerId, modelId: record.data.modelId, environmentBlocks: record.data.environment.blocks,
        ...(record.data.modelSwap === undefined ? {} : { modelSwap: record.data.modelSwap }),
        ...(record.data.withoutExtensions === undefined ? {} : { withoutExtensions: record.data.withoutExtensions }),
        ...(record.data.environment.turn === undefined ? {} : { environmentTurn: record.data.environment.turn }),
        status: 'streaming', parts: [], usage: null, requests: 0, readThrough: [], error: null, rejectedReason: null, deleted: false,
      }] }
    case 'run/rejected':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, status: 'rejected', rejectedReason: record.data.reason }))
    case 'run/end':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, status: statusOf(record.data.outcome), error: record.data.error === undefined ? null : { ...record.data.error, time: record.time } }))
    case 'run/stage-changed':
      return state
    case 'request/recipe':
      return patchAssistant(state, record.data.runId, (m) => ({
        ...m, requests: Math.max(m.requests, record.data.requestIndex + 1), readThrough: withReadPoint(m.readThrough, record.data.requestIndex, record.data.readThrough ?? record.seq - 1),
      }))
    case 'request/response':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, requests: Math.max(m.requests, record.data.requestIndex + 1), usage: addUsage(m.usage, record.data.usage), finish: record.data.finish }))
    case 'request/error':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, requests: Math.max(m.requests, record.data.requestIndex + 1), error: { name: record.data.error.name, message: record.data.error.message } }))
    case 'part/end':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, parts: [...m.parts, contentPart(record.data.kind, record.data.requestIndex, record.data.content, record.data.annotations, record.data.truncated === true)] }))
    case 'toolCall/call':
      return patchAssistant(state, record.data.runId, (m) => ({ ...m, parts: [...m.parts, { kind: 'tool', requestIndex: record.data.requestIndex, id: record.data.id, toolId: record.data.toolId, args: record.data.args, ...(record.data.ranBy === undefined ? {} : { ranBy: record.data.ranBy }), startedAt: record.time, status: 'pending' }] }))
    case 'toolCall/result': {
      const read = 'text' in record.data.result ? record.data.result.read : undefined
      const reading = read === undefined ? state : { ...state, readThrough: { ...state.readThrough, [read.handle]: read.through } }
      return patchAssistant(reading, record.data.runId, (m) => ({ ...m, parts: m.parts.map((p) => p.kind === 'tool' && p.id === record.data.id
        ? { ...p, endedAt: record.time, status: 'done', ok: record.data.ok, result: record.data.result, ...(record.data.decision === undefined ? {} : { decision: record.data.decision }) }
        : p) }))
    }
    case 'permission/asked':
      return { ...state, permissions: [...state.permissions, { requestId: record.data.requestId, time: record.time, runId: record.data.runId, toolCallId: record.data.toolCallId ?? null, title: record.data.title, effects: record.data.effects, decision: null, by: null }] }
    case 'permission/answered':
      return { ...state, permissions: state.permissions.map((p) => p.requestId === record.data.requestId ? { ...p, decision: record.data.decision, by: record.data.by, ...(record.data.always === true ? { always: true } : {}) } : p) }
    case 'permission/waived':
      return { ...state, permissions: [...state.permissions, { requestId: record.data.requestId, time: record.time, runId: record.data.runId, toolCallId: record.data.toolCallId ?? null, title: record.data.title, effects: record.data.effects, decision: 'allow', by: record.data.by }] }
    case 'notice/posted': {
      const { attachments, ...notice } = record.data
      return { ...state, notices: [...state.notices, { ...notice, seq: record.seq, time: record.time, attachments: attachments ?? [] }] }
    }
    case 'tools/loaded':
      return { ...state, meta: { ...state.meta, loadedTools: [...new Set([...(state.meta.loadedTools ?? []), ...record.data.names])] } }
    case 'handle/opened':
      return { ...state, handles: { ...state.handles, [String(record.data.name)]: { ...record.data, openedAt: record.time } } }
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

function becomesCurrent({ current, title }: BranchCreated['data']): boolean {
  const oldLedgerRetryOrEdit = current === undefined && title === undefined
  return current ?? oldLedgerRetryOrEdit
}

function withCurrent(state: FoldedSession, branchId: string): FoldedSession {
  const branch = state.branches[branchId]
  if (branch === undefined || (branch.aside === undefined && state.currentBranchId === branchId)) return state
  const { aside: _aside, ...own } = branch
  return { ...state, currentBranchId: branchId, branches: { ...state.branches, [branchId]: own } }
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
  const written = (a.cacheWriteInputTokens ?? 0) + (b.cacheWriteInputTokens ?? 0)
  const reasoning = (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0)
  if (a.cachedInputTokens !== undefined || b.cachedInputTokens !== undefined) out.cachedInputTokens = cached
  if (a.cacheWriteInputTokens !== undefined || b.cacheWriteInputTokens !== undefined) out.cacheWriteInputTokens = written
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

function withReadPoint(points: readonly number[], requestIndex: number, readThrough: number): number[] {
  const next = points.slice(0, requestIndex)
  while (next.length < requestIndex) next.push(next.at(-1) ?? readThrough)
  return [...next, readThrough, ...points.slice(requestIndex + 1)]
}
