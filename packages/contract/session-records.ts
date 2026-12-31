import type { Attachment, Inline, Ref } from './shapes.js'
import type { ModelChoice, TurnBlock } from './stages.js'

export type SessionKind = 'chat' | 'coding' | 'project'

export interface SessionChannelPeer {
  readonly kind: 'user' | 'group'
  readonly id: string
  readonly name?: string
}

export interface SessionChannel {
  readonly id: string
  readonly peer: SessionChannelPeer
}

export type RunOutcome = 'completed' | 'failed' | 'aborted'

export interface Usage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cachedInputTokens?: number
  readonly cacheWriteInputTokens?: number
  readonly reasoningTokens?: number
}

export type PartKind = 'text' | 'reasoning' | 'image'

export interface HandleRead {
  readonly handle: string
  readonly through: number
}

export interface ToolMedia {
  readonly name: string
  readonly ref: Ref
  readonly pages?: number
  /** 只画在桌面的工具卡上、不交给模型(比如电脑操控每一步之后的截图,省 token)。 */
  readonly cardOnly?: true
}

export type ToolResult = { readonly text: Inline; readonly fullBytes?: number; readonly read?: HandleRead; readonly media?: readonly ToolMedia[] } | { readonly ref: Ref }

export interface HandleSourceRef {
  readonly kind: string
  readonly ref: string
}

export type PermissionDecision = 'allow' | 'deny'

export interface SessionOrigin {
  readonly sessionId: string
  readonly messageId: string
}

export type NoticeKind = 'reply' | 'permission' | 'status' | 'file'

export interface NoticeAttachment {
  readonly path: string
  readonly name: string
  readonly mime: string
  readonly bytes: number
}

export interface NoticeFrom {
  readonly sessionId: string
  readonly runId: string | null
  readonly by: 'core' | `ext:${string}`
  readonly title?: string
}

export const NOTICE_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024

interface Rec<T extends string, D> {
  readonly type: T
  readonly data: D
}

export type LedgerOpened = Rec<'ledger/opened', { readonly ledger: 'session'; readonly version: number; readonly id: string }>

export type SessionCreated = Rec<'session/created', {
  readonly kind: SessionKind
  readonly spaceId?: string
  readonly title?: string
  readonly workdir?: string
  readonly parentSessionId?: string
  readonly ordinal?: number
  readonly providerId?: string
  readonly modelId?: string
  readonly channel?: SessionChannel
  readonly origin?: SessionOrigin
}>
export type SessionRenamed = Rec<'session/renamed', { readonly title: string; readonly by: 'user' | `ext:${string}` }>
export type SessionArchived = Rec<'session/archived', { readonly archived: boolean }>
export type SessionDeleted = Rec<'session/deleted', Record<string, never>>
export type SessionWorkdirChanged = Rec<'session/workdir-changed', { readonly workdir: string | null }>
export type SessionModelChanged = Rec<'session/model-changed', { readonly providerId: string; readonly modelId: string }>
export type SessionYoloChanged = Rec<'session/yolo-changed', { readonly yolo: boolean }>
export type SettingBy = 'user' | 'creation-default'
export type SessionConfigured = Rec<'session/configured', {
  readonly set?: Readonly<Record<string, unknown>>
  readonly clear?: readonly string[]
  readonly by: SettingBy
}>
export type SessionPinned = Rec<'session/pinned', { readonly pinned: boolean }>
export type SessionExited = Rec<'session/exited', { readonly ok: boolean; readonly summary: string; readonly by: 'agent' | 'user' }>
export type SessionReopened = Rec<'session/reopened', { readonly by: 'user' }>

export type SessionCompacted = Rec<'session/compacted', { readonly throughMessageId: string; readonly summary: Inline; readonly by: `ext:${string}`; readonly reason?: string }>

export type BranchCreated = Rec<'branch/created', { readonly branchId: string; readonly parentBranchId: string; readonly fromMessageId: string | null; readonly title?: string; readonly current?: boolean }>

export type MessageUser = Rec<'message/user', {
  readonly id: string
  readonly branchId: string
  readonly content: Inline
  readonly attachments: readonly Attachment[]
  readonly source: 'user' | 'task' | `ext:${string}` | `job:${string}` | `session:${string}`
  readonly origin?: SessionOrigin
  readonly queuedFor?: string
  readonly hops?: number
  readonly held?: true
}>
export type MessageDeleted = Rec<'message/deleted', { readonly messageId: string }>

export interface ModelSwap {
  readonly by: string
  readonly instead: ModelChoice
}

export type RunStart = Rec<'run/start', {
  readonly runId: string
  readonly branchId: string
  readonly userMessageId: string
  readonly origin: SessionOrigin
  readonly providerId: string
  readonly modelId: string
  readonly environmentHash: string
  readonly environment: { readonly turn?: readonly TurnBlock[]; readonly blocks: readonly TurnBlock[] }
  readonly modelSwap?: ModelSwap
  readonly withoutExtensions?: readonly string[]
}>
export type RunRejected = Rec<'run/rejected', { readonly runId: string; readonly by: `ext:${string}`; readonly reason: string }>
export type RunEnd = Rec<'run/end', {
  readonly runId: string
  readonly outcome: RunOutcome
  readonly error?: { readonly name: string; readonly message: string }
  readonly by?: 'user' | 'system' | `ext:${string}` | `session:${string}`
}>
export type RunStageChanged = Rec<'run/stage-changed', { readonly runId: string; readonly stage: string; readonly by: `ext:${string}`; readonly fields: readonly string[] }>

export type BudgetGroup = 'system' | 'environment' | 'tools' | 'history' | 'attachments'

export interface BudgetSegment {
  readonly group: BudgetGroup
  readonly name: string
  readonly chars: number
  readonly tokens: number
  readonly origin?: string
}

export interface RequestBudget {
  readonly method: string
  readonly segments: readonly BudgetSegment[]
  readonly totalChars: number
  readonly totalTokens: number
  readonly calibration: number
}

export type RequestRecipe = Rec<'request/recipe', {
  readonly runId: string
  readonly requestIndex: number
  readonly providerId: string
  readonly modelId: string
  readonly systemHash: string
  readonly messages: readonly { readonly seq: number; readonly contentHash: string }[]
  readonly environmentHash: string
  readonly budget?: RequestBudget
  readonly readThrough?: number
}>
export type RequestFinish = 'stop' | 'tool_calls' | 'length' | 'error'

export type RequestResponse = Rec<'request/response', {
  readonly runId: string
  readonly requestIndex: number
  readonly usage: Usage
  readonly finish: RequestFinish
}>
export type RequestError = Rec<'request/error', {
  readonly runId: string
  readonly requestIndex: number
  readonly error: { readonly name: string; readonly message: string; readonly status?: number }
}>

export type PartEnd = Rec<'part/end', {
  readonly runId: string
  readonly requestIndex: number
  readonly partIndex: number
  readonly kind: PartKind
  readonly content: Inline | Ref
  readonly annotations?: Readonly<Record<string, unknown>>
  readonly startedAt: number
  readonly endedAt: number

  readonly truncated?: true
}>

export type ToolCallCall = Rec<'toolCall/call', { readonly runId: string; readonly requestIndex: number; readonly id: string; readonly toolId: string; readonly args: unknown; readonly ranBy?: string }>
export type ToolCallResult = Rec<'toolCall/result', {
  readonly runId: string
  readonly id: string
  readonly result: ToolResult
  readonly ok: boolean
  readonly decision?: PermissionDecision
}>

export type PermissionAsked = Rec<'permission/asked', {
  readonly runId: string
  readonly requestId: string
  readonly toolCallId?: string
  readonly title: string
  readonly effects: readonly string[]
}>
export type PermissionAnswered = Rec<'permission/answered', { readonly requestId: string; readonly decision: PermissionDecision; readonly by: 'user' | 'policy' | 'timeout' | 'aborted' | 'interrupted' | `ext:${string}`; readonly always?: true }>
export type PermissionWaived = Rec<'permission/waived', {
  readonly runId: string
  readonly requestId: string
  readonly toolCallId?: string
  readonly title: string
  readonly effects: readonly string[]
  readonly by: 'yolo'
}>

export type NoticePosted = Rec<'notice/posted', {
  readonly id: string
  readonly branchId: string
  readonly kind: NoticeKind
  readonly from: NoticeFrom
  readonly text: string
  readonly requestId?: string
  readonly effects?: readonly string[]
  readonly attachments?: readonly NoticeAttachment[]
}>

export type ToolsLoaded = Rec<'tools/loaded', { readonly names: readonly string[]; readonly by: 'model' | 'user' }>

export type HandleOpened = Rec<'handle/opened', {
  readonly name: number
  readonly source: HandleSourceRef
  readonly label: string
  readonly file: string | null
  readonly from: string | null
  readonly note: string | null
}>

export type ExtRecord = Rec<`ext/${string}`, unknown>

export type BranchRestored = Rec<'branch/restored', { readonly branchId: string }>

export type SessionRecord =
  | LedgerOpened
  | SessionCreated | SessionRenamed | SessionArchived | SessionDeleted | SessionWorkdirChanged | SessionModelChanged | SessionYoloChanged | SessionConfigured | SessionPinned | SessionExited | SessionReopened | SessionCompacted
  | BranchCreated | BranchRestored
  | MessageUser | MessageDeleted
  | RunStart | RunRejected | RunEnd | RunStageChanged
  | RequestRecipe | RequestResponse | RequestError
  | PartEnd
  | ToolCallCall | ToolCallResult
  | PermissionAsked | PermissionAnswered | PermissionWaived
  | NoticePosted
  | ToolsLoaded
  | HandleOpened
  | ExtRecord

export type SealedSessionRecord = SessionRecord & { readonly seq: number; readonly time: number }

export const SESSION_RECORD_TYPES = [
  'ledger/opened',
  'session/created', 'session/renamed', 'session/archived', 'session/deleted', 'session/workdir-changed', 'session/model-changed', 'session/yolo-changed', 'session/configured', 'session/pinned', 'session/exited', 'session/reopened', 'session/compacted',
  'branch/created', 'branch/restored',
  'message/user', 'message/deleted',
  'run/start', 'run/rejected', 'run/end', 'run/stage-changed',
  'request/recipe', 'request/response', 'request/error',
  'part/end',
  'toolCall/call', 'toolCall/result',
  'permission/asked', 'permission/answered', 'permission/waived',
  'notice/posted',
  'tools/loaded',
  'handle/opened',
] as const satisfies readonly Exclude<SessionRecord, ExtRecord>['type'][]

export const SESSION_LEDGER_VERSION = 1
export const ROOT_BRANCH_ID = 'main'

export function extIdOf(type: string): string | null {
  const match = /^ext\/([^/]+)\//.exec(type)
  return match ? match[1] : null
}
