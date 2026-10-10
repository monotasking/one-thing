/**
 * 会话账本的记录类型。每条记录自足:读这一行就知道发生了什么,不需要前文。记录类型只加不改;改语义就加新类型,
 * 折账两种都认。`ext/<id>/*` 是扩展自己的事实,核心不看内容。
 *
 * 没有流式块记录:块是信号,块结束才落 `part/end`(U16)。没有 `run/aborted`:一轮只有一条收场记录 `run/end`,
 * 中止是它的 `outcome`。
 */
import type { Inline, Ref } from './shapes.js'

export type SessionKind = 'chat'

export type RunOutcome = 'completed' | 'failed' | 'aborted'

export interface Usage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cachedInputTokens?: number
  readonly reasoningTokens?: number
}

export type PartKind = 'text' | 'reasoning' | 'image'

export type ToolResult = { readonly text: Inline } | { readonly ref: Ref }

export type PermissionDecision = 'allow' | 'deny'

interface Rec<T extends string, D> {
  readonly type: T
  readonly data: D
}

// ── 账本自己 ──
export type LedgerOpened = Rec<'ledger/opened', { readonly ledger: 'session'; readonly version: number; readonly id: string }>

// ── 会话元数据:每条都是用户或系统做的一件事 ──
export type SessionCreated = Rec<'session/created', {
  readonly kind: SessionKind
  readonly title?: string
  readonly workdir?: string
  readonly providerId?: string
  readonly modelId?: string
}>
export type SessionRenamed = Rec<'session/renamed', { readonly title: string; readonly by: 'user' | `ext:${string}` }>
export type SessionArchived = Rec<'session/archived', { readonly archived: boolean }>
export type SessionDeleted = Rec<'session/deleted', Record<string, never>>
export type SessionWorkdirChanged = Rec<'session/workdir-changed', { readonly workdir: string | null }>
export type SessionModelChanged = Rec<'session/model-changed', { readonly providerId: string; readonly modelId: string }>
/** 压缩闸的落点:`throughMessageId` 及之前的历史对模型只剩 `summary`;界面照旧显示全部。 */
export type SessionCompacted = Rec<'session/compacted', { readonly throughMessageId: string; readonly summary: Inline; readonly by: `ext:${string}` }>

// ── 分支 ──
export type BranchCreated = Rec<'branch/created', { readonly branchId: string; readonly parentBranchId: string; readonly fromMessageId: string }>

// ── 用户消息 ──
export type MessageUser = Rec<'message/user', {
  readonly id: string
  readonly branchId: string
  readonly content: Inline
  readonly attachments: readonly Ref[]
  readonly source: 'user' | `ext:${string}`
}>
export type MessageDeleted = Rec<'message/deleted', { readonly messageId: string }>

// ── 一轮 ──
export type RunStart = Rec<'run/start', {
  readonly runId: string
  readonly branchId: string
  readonly userMessageId: string
  readonly providerId: string
  readonly modelId: string
  readonly environmentHash: string
}>
export type RunRejected = Rec<'run/rejected', { readonly runId: string; readonly by: `ext:${string}`; readonly reason: string }>
export type RunEnd = Rec<'run/end', {
  readonly runId: string
  readonly outcome: RunOutcome
  readonly error?: { readonly name: string; readonly message: string }
  readonly by?: 'user' | `ext:${string}`
}>
export type RunStageChanged = Rec<'run/stage-changed', { readonly runId: string; readonly stage: string; readonly by: `ext:${string}`; readonly fields: readonly string[] }>

// ── 一次模型请求 ──
export type RequestRecipe = Rec<'request/recipe', {
  readonly runId: string
  readonly requestIndex: number
  readonly providerId: string
  readonly modelId: string
  readonly systemHash: string
  readonly messages: readonly { readonly seq: number; readonly contentHash: string }[]
  readonly environmentHash: string
}>
export type RequestResponse = Rec<'request/response', {
  readonly runId: string
  readonly requestIndex: number
  readonly usage: Usage
  readonly finish: 'stop' | 'tool_calls' | 'length' | 'error'
}>
export type RequestError = Rec<'request/error', {
  readonly runId: string
  readonly requestIndex: number
  readonly error: { readonly name: string; readonly message: string; readonly status?: number }
}>

// ── 回复里的一个内容块(块结束时落账;流式块是信号) ──
export type PartEnd = Rec<'part/end', {
  readonly runId: string
  readonly requestIndex: number
  readonly partIndex: number
  readonly kind: PartKind
  readonly content: Inline | Ref
  readonly annotations?: Readonly<Record<string, unknown>>
  readonly startedAt: number
  readonly endedAt: number
  /** 中止时把已收到的写成一条带 truncated 的块;账本里不存在没有 end 的块。 */
  readonly truncated?: true
}>

// ── 工具调用 ──
export type ToolCallCall = Rec<'toolCall/call', { readonly runId: string; readonly id: string; readonly toolId: string; readonly args: unknown }>
export type ToolCallResult = Rec<'toolCall/result', {
  readonly runId: string
  readonly id: string
  readonly result: ToolResult
  readonly ok: boolean
  readonly decision?: PermissionDecision
}>

// ── 权限卡 ──
export type PermissionAsked = Rec<'permission/asked', {
  readonly runId: string
  readonly requestId: string
  readonly toolCallId?: string
  readonly title: string
  readonly effects: readonly string[]
}>
export type PermissionAnswered = Rec<'permission/answered', { readonly requestId: string; readonly decision: PermissionDecision; readonly by: 'user' | 'policy' | 'timeout' }>

// ── 上下文更新:这轮请求在最新用户消息后多带了哪些块 ──
export type ContextTurnUpdate = Rec<'context/turn-update', {
  readonly messageId: string
  readonly runId: string
  readonly set: Readonly<Record<string, Inline>>
  readonly removed: readonly string[]
}>

// ── 扩展自己的事实:核心存成不透明节点 ──
export type ExtRecord = Rec<`ext/${string}`, unknown>

export type SessionRecord =
  | LedgerOpened
  | SessionCreated | SessionRenamed | SessionArchived | SessionDeleted | SessionWorkdirChanged | SessionModelChanged | SessionCompacted
  | BranchCreated
  | MessageUser | MessageDeleted
  | RunStart | RunRejected | RunEnd | RunStageChanged
  | RequestRecipe | RequestResponse | RequestError
  | PartEnd
  | ToolCallCall | ToolCallResult
  | PermissionAsked | PermissionAnswered
  | ContextTurnUpdate
  | ExtRecord

/** 账本盖上的两格。 */
export type SealedSessionRecord = SessionRecord & { readonly seq: number; readonly time: number }

/** 全部核心记录类型(运行期可枚举;金样测试用它断言每种类型都有用例)。`ext/<id>/*` 不在里面,它是开放的。 */
export const SESSION_RECORD_TYPES = [
  'ledger/opened',
  'session/created', 'session/renamed', 'session/archived', 'session/deleted', 'session/workdir-changed', 'session/model-changed', 'session/compacted',
  'branch/created',
  'message/user', 'message/deleted',
  'run/start', 'run/rejected', 'run/end', 'run/stage-changed',
  'request/recipe', 'request/response', 'request/error',
  'part/end',
  'toolCall/call', 'toolCall/result',
  'permission/asked', 'permission/answered',
  'context/turn-update',
] as const satisfies readonly Exclude<SessionRecord, ExtRecord>['type'][]

export const SESSION_LEDGER_VERSION = 1
export const ROOT_BRANCH_ID = 'main'

export function extIdOf(type: string): string | null {
  const match = /^ext\/([^/]+)\//.exec(type)
  return match ? match[1] : null
}
