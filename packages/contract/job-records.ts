interface Rec<T extends string, D> {
  readonly type: T
  readonly data: D
}

export type JobNodeKind = 'run' | 'call' | 'wait' | 'fanout'

export type JobActor = 'user' | 'event' | `ext:${string}`

export type JobWaitCondition =
  | { readonly kind: 'inbox'; readonly source?: string; readonly eventKind?: string }
  | { readonly kind: 'ledger'; readonly sessionId: string; readonly recordType: string }
  | { readonly kind: 'confirm' }

export type WorkflowEdge = string | null

export interface WorkflowSessionCreate {
  readonly kind: 'coding' | 'chat' | 'project'
  readonly workdir?: string
  readonly parentSessionId?: string
  readonly title?: string
}

export type WorkflowRunSession = { readonly id: string } | { readonly create: WorkflowSessionCreate }

export interface WorkflowRunNode {
  readonly kind: 'run'
  readonly session: WorkflowRunSession
  readonly message: string
  readonly next: WorkflowEdge
}

export interface WorkflowCallNode {
  readonly kind: 'call'
  readonly providerId?: string
  readonly modelId?: string
  readonly system?: string
  readonly prompt: string
  readonly next: WorkflowEdge
}

export interface WorkflowWaitNode {
  readonly kind: 'wait'
  readonly on: JobWaitCondition
  readonly next: WorkflowEdge
}

export interface WorkflowModelOverride {
  readonly providerId?: string
  readonly modelId?: string
}

export interface WorkflowFanoutRun {
  readonly message: string
  readonly override?: WorkflowModelOverride
  readonly title?: string
}

export interface WorkflowFanoutNode {
  readonly kind: 'fanout'
  readonly session: { readonly id: string }
  readonly from?: 'latest' | { readonly messageId: string | null }
  readonly runs: readonly WorkflowFanoutRun[]
  readonly next: WorkflowEdge
}

export interface FanoutBranchOutput {
  readonly branchId: string
  readonly providerId: string
  readonly modelId: string
  readonly text: string | null
}

export type WorkflowNode = WorkflowRunNode | WorkflowCallNode | WorkflowWaitNode | WorkflowFanoutNode

export interface Workflow {
  readonly id: string
  readonly title?: string
  readonly start: string
  readonly nodes: Readonly<Record<string, WorkflowNode>>
}

export type JobLedgerOpened = Rec<'ledger/opened', { readonly ledger: 'job'; readonly version: number; readonly id: string }>

export type JobCreated = Rec<'job/created', {
  readonly workflowId: string
  readonly spaceId?: string
  readonly title?: string
  readonly sessionId: string | null
  readonly input?: unknown
  readonly by: JobActor
  readonly workflow?: Workflow
  readonly dedupeKey?: string
}>

export type JobNodeStarted = Rec<'job/node-started', {
  readonly nodeId: string
  readonly kind: JobNodeKind
  readonly runId: string | null
  readonly sessionId?: string
  readonly runIds?: readonly string[]
  readonly branchIds?: readonly string[]
}>

export type JobNodeEnded = Rec<'job/node-ended', {
  readonly nodeId: string
  readonly outcome: 'completed' | 'failed' | 'interrupted' | 'cancelled'
  readonly output?: unknown
  readonly reason?: string
}>

export type JobWaiting = Rec<'job/waiting', { readonly nodeId: string; readonly on: JobWaitCondition; readonly afterSeq?: number }>

export type JobWoke = Rec<'job/woke', { readonly nodeId: string; readonly inboxSeq: number | null }>

export type JobPaused = Rec<'job/paused', { readonly by: JobActor; readonly reason?: string }>

export type JobResumed = Rec<'job/resumed', { readonly by: JobActor }>

export type JobEnded = Rec<'job/ended', { readonly outcome: 'completed' | 'failed' | 'cancelled'; readonly reason?: string }>

export type JobRecord = JobLedgerOpened | JobCreated | JobNodeStarted | JobNodeEnded | JobWaiting | JobWoke | JobPaused | JobResumed | JobEnded

export type SealedJobRecord = JobRecord & { readonly seq: number; readonly time: number }

export const JOB_NODE_KINDS = ['run', 'call', 'wait', 'fanout'] as const satisfies readonly JobNodeKind[]

export const JOB_RECORD_TYPES = [
  'ledger/opened',
  'job/created', 'job/node-started', 'job/node-ended', 'job/waiting', 'job/woke', 'job/paused', 'job/resumed', 'job/ended',
] as const satisfies readonly JobRecord['type'][]

export const JOB_LEDGER_VERSION = 1
