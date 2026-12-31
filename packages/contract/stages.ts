import type { Attachment, Inline, Ref } from './shapes.js'
import type { PermissionDecision, SessionChannel, SessionKind, ToolMedia, ToolResult, Usage } from './session-records.js'

export type Stage =
  | 'settings'
  | 'memory'
  | 'contribute'
  | 'turnSetup'
  | 'compact'
  | 'view'
  | 'request.before'
  | 'request.after'
  | 'part.chunk'
  | 'part.end'
  | 'toolCall.before'
  | 'toolCall.after'
  | 'settle'

declare const appendableBrand: unique symbol
export type Appendable<T> = readonly T[] & { readonly [appendableBrand]: true }
export const appendable = <T>(items: readonly T[] = []): Appendable<T> => items as Appendable<T>

export const THINKING_LEVELS = ['off', 'on', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export type ThinkingLevel = (typeof THINKING_LEVELS)[number]

export type ThinkingEffort = Exclude<ThinkingLevel, 'off' | 'on'>

export interface ModelThinking {
  readonly levels: readonly ThinkingLevel[]
  readonly default: ThinkingLevel
}

export interface SystemSegment {
  readonly id: string
  readonly text: string
  readonly order?: number
}

export interface TurnBlock {
  readonly key: string
  readonly text: Inline
}

export type SystemPromptMode = { readonly mode: 'compose' } | { readonly mode: 'replace'; readonly text: string }

export interface CallFact {
  readonly number: number
  readonly label: string
  readonly toolId: string
  readonly state: 'running' | 'queued' | 'ended'
  readonly runningMinutes: number | null
  readonly ending: string | null
}

export interface TaskIdentity {
  readonly id: string
  readonly parentId: string | null
  readonly spaceId: string
  readonly kind: SessionKind
  readonly ordinal: number | null
  readonly channel: SessionChannel | null
}

export interface ModelChoice {
  readonly providerId: string
  readonly modelId: string
}

export interface SettingSource {
  readonly kind: string
  readonly label: string
}

export interface SettingPreset<Value = unknown> {
  readonly value: Value
  readonly from: SettingSource
  readonly insteadOfOwn?: string
}

export interface SettingPresets {
  readonly model?: SettingPreset<ModelChoice>
  readonly thinking?: SettingPreset<ThinkingLevel>
  readonly tools?: SettingPreset<readonly string[]>
  readonly [key: string]: SettingPreset | undefined
}

export const READS_HANDLES_ONLY = 'reads-handles-only'

export interface TaskSettings {
  readonly workdir: string | null
  readonly yolo: boolean
  readonly providerId: string
  readonly modelId: string
  readonly thinking: ThinkingLevel | null
  readonly executor: string
  readonly systemPrompt: SystemPromptMode
  readonly flags: Readonly<Record<string, boolean>>
  readonly tools: readonly string[]
  readonly toolNames: readonly string[]
  readonly values: Readonly<Record<string, unknown>>
}

export interface OpenName {
  readonly name: string
  readonly label: string
  readonly read: boolean
  readonly write: boolean
  readonly state: string | null
}

export interface TaskOpen {
  readonly calls: readonly CallFact[]
  readonly names: readonly OpenName[]
}

export interface TaskMemory {
  readonly system: readonly SystemSegment[]
  readonly turn: readonly TurnBlock[]
}

export interface SessionTask {
  readonly identity: TaskIdentity
  readonly settings: TaskSettings
  readonly open: TaskOpen
  readonly memory: TaskMemory
  readonly ext: Readonly<Record<string, unknown>>
  readonly inputsHash: string
}

export interface SettingsStage {
  readonly identity: TaskIdentity
  readonly ext: Readonly<Record<string, unknown>>
  readonly own: Readonly<Record<string, unknown>>
  readonly model: ModelChoice
  executor: string
  systemPrompt: SystemPromptMode
  flags: Readonly<Record<string, boolean>>
  presets: SettingPresets
  requiredTools: Appendable<string>
}

export interface ToolsChange {
  readonly set?: readonly string[]
  readonly add?: readonly string[]
  readonly remove?: readonly string[]
}

export interface ContributeStage {
  readonly identity: TaskIdentity
  readonly ext: Readonly<Record<string, unknown>>
  readonly own: Readonly<Record<string, unknown>>
  readonly settings: TaskSettings
  tools: ToolsChange
  model: ModelChoice
  thinking: ThinkingLevel
  values: Readonly<Record<string, unknown>>
  system: Appendable<SystemSegment>
  turn: Appendable<TurnBlock>
}

export interface MemoryStage {
  readonly identity: TaskIdentity
  readonly settings: TaskSettings
  readonly open: TaskOpen
  readonly ext: Readonly<Record<string, unknown>>
  system: Appendable<SystemSegment>
  turn: Appendable<TurnBlock>
}

export interface TurnOverride {
  readonly providerId?: string
  readonly modelId?: string
  readonly systemPrompt?: SystemPromptMode
}

export interface AskPolicy {
  readonly wait: number | 'forever'
  readonly unanswered: 'reject' | 'ask-again'
}

export interface TurnSetup {
  readonly runId: string
  readonly sessionId: string
  readonly branchId: string
  readonly userMessage: { readonly id: string; readonly content: Inline; readonly source: string }
  readonly task: SessionTask
  readonly isFirstInSession: boolean
  override: TurnOverride
  askPolicy: AskPolicy
  reject: { readonly by: string; readonly reason: string } | null
  promptEphemeral: Appendable<TurnBlock>
}

export type HistoryPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'reasoning'; readonly text: string; readonly signature?: string; readonly encryptedContent?: string; readonly thoughtSignature?: string }
  | { readonly kind: 'image_ref'; readonly ref: Ref }
  | { readonly kind: 'attachment'; readonly attachment: Attachment }
  | { readonly kind: 'text_blob'; readonly ref: Ref }
  | { readonly kind: 'reasoning_blob'; readonly ref: Ref; readonly signature?: string; readonly encryptedContent?: string; readonly thoughtSignature?: string }
  | { readonly kind: 'tool_use'; readonly id: string; readonly name: string; readonly input: unknown }
  | { readonly kind: 'tool_result'; readonly toolUseId: string; readonly content: string; readonly isError: boolean; readonly media?: readonly ToolMedia[] }
  | { readonly kind: 'tool_result_blob'; readonly toolUseId: string; readonly ref: Ref; readonly isError: boolean; readonly media?: readonly ToolMedia[] }

export interface HistoryMessage {
  readonly id: string
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: readonly HistoryPart[]
}

export const COMPACTED_MESSAGE_ID_PREFIX = 'compacted@'

export interface ModelMedia {
  readonly kind: 'image' | 'document'
  readonly mime: string
  readonly name: string
  readonly data: string
}

export type ModelContentPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'reasoning'; readonly text: string; readonly signature?: string; readonly encryptedContent?: string; readonly thoughtSignature?: string }
  | ModelMedia
  | { readonly kind: 'tool_use'; readonly id: string; readonly name: string; readonly input: unknown }
  | { readonly kind: 'tool_result'; readonly toolUseId: string; readonly content: string; readonly isError: boolean; readonly media?: readonly ModelMedia[] }

export interface ModelMessage {
  readonly id: string
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: readonly ModelContentPart[]
}

export interface Compaction {
  readonly throughMessageId: string
  readonly summary: string
}

export interface Compact {
  readonly trigger: 'auto' | 'manual'
  readonly branchId: string
  readonly messages: readonly ModelMessage[]
  readonly landable: readonly string[]
  readonly usedTokens: number
  readonly contextWindow: number
  readonly maxOutputTokens: number
  readonly providerId: string
  readonly modelId: string
}

export interface View {
  readonly runId: string
  readonly messages: readonly ModelMessage[]
  hide: Appendable<string>
  replace: Readonly<Record<string, readonly ModelContentPart[]>>
}

export interface ToolSpec {
  readonly name: string
  readonly description: string
  readonly inputSchema: unknown
  readonly origin: string
}

export interface RequestAttribution {
  readonly system: readonly { readonly name: string; readonly text: string }[]
}

export interface RequestParams {
  readonly temperature?: number
  readonly maxTokens?: number
  readonly thinking?: ThinkingLevel
  readonly extra?: Readonly<Record<string, unknown>>
}

export interface RequestBefore {
  readonly runId: string
  readonly index: number
  readonly providerId: string
  readonly modelId: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly tools: readonly ToolSpec[]
  readonly inputTokens: number
  params: RequestParams
}

export interface RequestAfter {
  readonly runId: string
  readonly index: number
  readonly providerId: string
  readonly modelId: string
  readonly purpose: 'turn' | string
  readonly params: RequestParams
  readonly usage: Usage
  readonly finish: 'stop' | 'tool_calls' | 'length' | 'error'
  readonly error: { readonly name: string; readonly message: string } | null
}

export type PartKind = 'text' | 'reasoning' | 'image' | 'tool_input'

export interface PartChunk {
  readonly runId: string
  readonly requestIndex: number
  readonly partIndex: number
  readonly kind: PartKind
  readonly text: string
  readonly seq: number
}

export interface PartEnd {
  readonly runId: string
  readonly requestIndex: number
  readonly partIndex: number
  readonly kind: PartKind
  readonly raw: Inline | Ref
  content: Inline | Ref
  annotations: Readonly<Record<string, unknown>>
}

export interface ToolCallBefore {
  readonly runId: string
  readonly id: string
  readonly toolId: string
  readonly args: unknown
  veto: { readonly by: string; readonly reason: string } | null
}

export type ToolResultData = ToolResult

export interface ToolCallAfter {
  readonly runId: string
  readonly id: string
  readonly toolId: string
  readonly args: unknown
  readonly effects: readonly string[]
  readonly decision: PermissionDecision
  result: ToolResultData
  ok: boolean
  notes: Appendable<string>
}

export interface Settle {
  readonly runId: string
  readonly outcome: 'completed' | 'failed' | 'aborted' | 'rejected'
  readonly lastAssistantText: Inline | null
  readonly usage: Usage
  readonly requests: number
}

export interface StageData {
  settings: SettingsStage
  memory: MemoryStage
  contribute: ContributeStage
  turnSetup: TurnSetup
  compact: Compact
  view: View
  'request.before': RequestBefore
  'request.after': RequestAfter
  'part.chunk': PartChunk
  'part.end': PartEnd
  'toolCall.before': ToolCallBefore
  'toolCall.after': ToolCallAfter
  settle: Settle
}

type IfEquals<X, Y, A, B> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? A : B
export type MutableKeys<T> = { [K in keyof T]-?: IfEquals<{ [Q in K]: T[K] }, { -readonly [Q in K]: T[K] }, K, never> }[keyof T]
type PatchValue<V> = V extends Appendable<infer T> ? readonly T[] : V
export type Patch<S extends Stage> = { readonly [K in MutableKeys<StageData[S]>]?: PatchValue<StageData[S][K]> }

export interface RegisterOptions {
  readonly when?: { readonly provider: string }
}

export interface StageAnswers {
  compact: { readonly options: { readonly at?: number | null }; readonly answer: Compaction }
}
export type AnswerStage = keyof StageAnswers
export type AnswerOptions<S extends AnswerStage> = StageAnswers[S]['options'] & RegisterOptions
export type StageAnswer<S extends AnswerStage> = StageAnswers[S]['answer']

export const COMPACT_AT = 0.8

export type StageMode = 'transform' | 'observe' | 'answer'
export type StageOnFail = 'keep' | 'veto' | 'fail'

export interface StageSpec {
  readonly budgetMs: number
  readonly onFail: StageOnFail
  readonly modes: readonly StageMode[]
  readonly sync: boolean
}

export const STAGES: Readonly<Record<Stage, StageSpec>> = {
  settings: { budgetMs: 50, onFail: 'keep', modes: ['transform', 'observe'], sync: true },
  memory: { budgetMs: 50, onFail: 'keep', modes: ['transform', 'observe'], sync: true },
  contribute: { budgetMs: 1_000, onFail: 'keep', modes: ['transform'], sync: false },
  turnSetup: { budgetMs: 2_000, onFail: 'keep', modes: ['transform', 'observe'], sync: false },
  compact: { budgetMs: Number.POSITIVE_INFINITY, onFail: 'fail', modes: ['answer'], sync: false },
  view: { budgetMs: Number.POSITIVE_INFINITY, onFail: 'fail', modes: ['transform', 'observe'], sync: false },
  'request.before': { budgetMs: 50, onFail: 'keep', modes: ['transform', 'observe'], sync: false },
  'request.after': { budgetMs: 5_000, onFail: 'keep', modes: ['observe'], sync: false },
  'part.chunk': { budgetMs: 5_000, onFail: 'keep', modes: ['observe'], sync: false },
  'part.end': { budgetMs: 2_000, onFail: 'keep', modes: ['transform', 'observe'], sync: false },
  'toolCall.before': { budgetMs: 30_000, onFail: 'veto', modes: ['transform', 'observe'], sync: false },
  'toolCall.after': { budgetMs: 2_000, onFail: 'keep', modes: ['transform', 'observe'], sync: false },
  settle: { budgetMs: 5_000, onFail: 'keep', modes: ['observe'], sync: false },
}

export const STAGE_NAMES = Object.keys(STAGES) as readonly Stage[]

export const ANSWER_STAGES = ['compact'] as const satisfies readonly AnswerStage[]

export type TransformStage = { [S in Stage]: [MutableKeys<StageData[S]>] extends [never] ? never : S }[Stage]

export const MUTABLE_FIELDS: { readonly [S in Stage]: readonly MutableKeys<StageData[S]>[] } = {
  settings: ['executor', 'systemPrompt', 'flags', 'presets', 'requiredTools'],
  memory: ['system', 'turn'],
  contribute: ['tools', 'model', 'thinking', 'values', 'system', 'turn'],
  turnSetup: ['override', 'askPolicy', 'reject', 'promptEphemeral'],
  compact: [],
  view: ['hide', 'replace'],
  'request.before': ['params'],
  'request.after': [],
  'part.chunk': [],
  'part.end': ['content', 'annotations'],
  'toolCall.before': ['veto'],
  'toolCall.after': ['result', 'ok', 'notes'],
  settle: [],
}

export const APPENDABLE_FIELDS: Readonly<Partial<Record<Stage, readonly string[]>>> = {
  settings: ['requiredTools'],
  memory: ['system', 'turn'],
  contribute: ['system', 'turn'],
  turnSetup: ['promptEphemeral'],
  view: ['hide'],
  'toolCall.after': ['notes'],
}

export const RECORD_FIELDS: Readonly<Partial<Record<Stage, readonly string[]>>> = {
  settings: ['flags', 'presets'],
  view: ['replace'],
  'part.end': ['annotations'],
}

export const MOVED_FIELDS: Readonly<Partial<Record<Stage, Readonly<Record<string, string>>>>> = {
  view: { compact: "压缩不在这里交了,改用 api.stages.answer('compact', …)" },
}
