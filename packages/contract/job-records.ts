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

export type JobLedgerOpened = Rec<'ledger/opened', { readonly ledger: 'job'; readonly version: number; readonly id: string }>

export type JobCreated = Rec<'job/created', {
  readonly workflowId: string
  readonly title?: string
  readonly sessionId: string | null
  readonly input?: unknown
  readonly by: JobActor
}>

export type JobNodeStarted = Rec<'job/node-started', {
  readonly nodeId: string
  readonly kind: JobNodeKind
  readonly runId: string | null
}>

export type JobNodeEnded = Rec<'job/node-ended', {
  readonly nodeId: string
  readonly outcome: 'completed' | 'failed' | 'interrupted'
  readonly output?: unknown
}>

export type JobWaiting = Rec<'job/waiting', { readonly nodeId: string; readonly on: JobWaitCondition }>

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
