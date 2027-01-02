import type { RunFault } from './run-fault'

export type ProjectedToolCallStatus =
  | 'pending'
  | 'queued'
  | 'received'
  | 'executing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'input-streaming'

export interface ProjectedToolCall {
  id: string
  toolId: string
  toolName: string
  ranBy?: string
  arguments: Record<string, unknown>
  status: ProjectedToolCallStatus
  result?: unknown
  error?: string
  rejected?: boolean
  rejectionReason?: string
  timestamp: number
  receivedAt?: number
  startTime?: number
  endTime?: number
  durationMs?: number
  requiresConfirmation?: boolean
  streamingArgs?: string
  liveAt?: number
  progress?: ProjectedToolProgress
  changes?: unknown
}

export interface ProjectedToolProgress {
  message?: string
  ratio?: number
  outputTail?: string
}

export type ProjectedStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'awaiting-confirmation'
  | 'cancelled'

export interface ProjectedStepUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  providerCostUSD?: number
}

export type ProjectedStepType = 'skill-read' | 'tool-call' | 'thinking' | 'file-read' | 'file-write' | 'command'

export interface ProjectedStep {
  id: string
  type: ProjectedStepType
  title: string
  childSteps?: ProjectedStep[]
  status: ProjectedStepStatus
  timestamp: number
  turnIndex?: number
  toolCallId?: string
  toolCall?: ProjectedToolCall
  result?: string
  error?: string
  rejected?: boolean
  rejectionReason?: string
  partialResult?: unknown
  partialResultIsPartial?: boolean
  usage?: ProjectedStepUsage
}

export type ProjectedContentPart =
  | { type: 'text'; content: string; turnIndex?: number; partIndex?: number }
  | { type: 'reasoning'; content: string; turnIndex?: number; partIndex?: number }
  | { type: 'image'; blob: { hash: string; bytes: number; mime?: string }; turnIndex?: number; partIndex?: number }
  | { type: 'provider-data'; providerData: unknown; turnIndex?: number }
  | { type: 'provider-data'; blob: { hash: string; bytes: number; mime?: string }; turnIndex?: number }

export type ProjectedStopKind = 'output-limit' | 'content-filter'

export interface ProjectedMessageStop {
  kind: ProjectedStopKind
  reason: string
  maxTokens?: number
  outputTokens?: number
  reasoningTokens?: number
}

export interface ProjectedMessageRoute {
  requested: string
  provider: string
  reason: 'sibling-api'
}

export interface ProjectedTurnContext {
  set?: Record<string, string>
  removed?: string[]
}

export interface ProjectedBranches {
  index: number
  ids: readonly string[]
  current?: number
}

export function projectedBranchesOf(message: ProjectedMessage): ProjectedBranches | undefined {
  const raw = message.branches as Partial<ProjectedBranches> | undefined
  if (!raw || !Array.isArray(raw.ids) || raw.ids.length < 2 || typeof raw.index !== 'number') return undefined
  return raw as ProjectedBranches
}

export interface ProjectedTranslation {
  target: string
  text: string
}

export function projectedTranslationOf(message: ProjectedMessage): ProjectedTranslation | undefined {
  const raw = message.translation as Partial<ProjectedTranslation> | undefined
  return raw && typeof raw.text === 'string' && typeof raw.target === 'string' ? (raw as ProjectedTranslation) : undefined
}

export interface ProjectedCompareEntry {
  providerId: string
  modelId: string
  branchId?: string
  status: 'pending' | 'streaming' | 'completed' | 'failed'
}

export interface ProjectedCompareRun {
  jobId: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  entries: readonly ProjectedCompareEntry[]
  verdict: string | null
}

export interface ProjectedCompare {
  runs: readonly ProjectedCompareRun[]
}

export function projectedCompareOf(message: ProjectedMessage): ProjectedCompare | undefined {
  const raw = message.compare as Partial<ProjectedCompare> | undefined
  return raw && Array.isArray(raw.runs) && raw.runs.length > 0 ? (raw as ProjectedCompare) : undefined
}

export function projectedTurnStartOf(message: ProjectedMessage): boolean {
  return message.turnStart === true
}

export type ProjectedWriter =
  | { readonly kind: 'session'; readonly id: string }
  | { readonly kind: 'parent' }
  | { readonly kind: 'task' }
  | { readonly kind: 'timer' }
  | { readonly kind: 'extension'; readonly id: string }

export function projectedWriterOf(message: ProjectedMessage): ProjectedWriter | undefined {
  return message.writtenBy as ProjectedWriter | undefined
}

export function saidOnWechat(message: ProjectedMessage): boolean {
  return message.onWechat === true
}

export function projectedSenderOf(message: ProjectedMessage): string | undefined {
  const writer = projectedWriterOf(message)
  return writer?.kind === 'session' ? writer.id : undefined
}

export interface ProjectedFailedRun {
  readonly runId: string
  readonly fault: RunFault
}

export function projectedFailedRunOf(message: ProjectedMessage): ProjectedFailedRun | undefined {
  const raw = message.failedRun as Partial<ProjectedFailedRun> | undefined
  return raw && typeof raw.runId === 'string' && raw.fault !== undefined ? (raw as ProjectedFailedRun) : undefined
}

export interface ProjectedExtensionMarks {
  readonly modelSwap?: { readonly model: string; readonly by: string; readonly instead: string }
  readonly inactive: readonly string[]
}

export interface ProjectedMessage {
  id: string
  role: 'user' | 'assistant' | 'error' | 'system'
  content: string
  timestamp: number
  isStreaming?: boolean
  errorDetails?: string
  reasoning?: string
  toolCalls?: ProjectedToolCall[]
  contentParts?: ProjectedContentPart[]
  model?: string
  provider?: string
  agentId?: string
  steps?: ProjectedStep[]
  skillUsed?: string
  thinkingTime?: number
  turnContext?: ProjectedTurnContext
  stop?: ProjectedMessageStop
  route?: ProjectedMessageRoute
  usage?: ProjectedStepUsage
  eventSeq?: number
  [key: string]: unknown
}

export interface LedgerNotice {
  id: string
  beforeMessageId?: string
  level: 'info' | 'warn'
  who: string
  message: string
  openSessionId?: string
}

export function projectedExtensionMarksOf(message: ProjectedMessage): ProjectedExtensionMarks | undefined {
  return message.extensionMarks as ProjectedExtensionMarks | undefined
}

export interface ProjectedDeclinedProposals {
  readonly callIds: readonly string[]
}

const NONE_DECLINED: readonly string[] = []

export function projectedDeclinedProposalsOf(message: ProjectedMessage): readonly string[] {
  const raw = message.declinedProposals as Partial<ProjectedDeclinedProposals> | undefined
  return Array.isArray(raw?.callIds) ? raw.callIds : NONE_DECLINED
}
