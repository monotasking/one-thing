import type { Mutation, Query } from './kernel'


export type TaskStatus = 'running' | 'waiting' | 'paused' | 'interrupted' | 'completed' | 'failed' | 'cancelled'

export type TaskWaitingFor = 'confirm' | 'event' | 'session'

export interface TaskCard {
  readonly id: string
  readonly spaceId: string
  readonly title: string | null
  readonly status: TaskStatus
  readonly waitingFor: TaskWaitingFor | null
  readonly updatedAt: number | null
}

export type TaskStepKind = 'session' | 'model' | 'confirm' | 'event' | 'sessionEvent' | 'branches'

export type TaskStepState = 'pending' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled' | 'interrupted'

export interface TaskStep {
  readonly id: string
  readonly kind: TaskStepKind
  readonly state: TaskStepState
  readonly output: string | null
  readonly sessionId: string | null
}

export type TaskEventKind = 'created' | 'stepStarted' | 'stepDone' | 'stepFailed' | 'stepCancelled' | 'stepInterrupted' | 'waiting' | 'woke' | 'paused' | 'resumed' | 'completed' | 'failed' | 'cancelled'

export interface TaskEvent {
  readonly seq: number
  readonly time: number
  readonly kind: TaskEventKind
  readonly step: number | null
  readonly waitingFor: TaskWaitingFor | null
  readonly reason: string | null
}

export interface TaskDetail {
  readonly card: TaskCard
  readonly kind: string | null
  readonly input: unknown
  readonly steps: readonly TaskStep[]
  readonly currentStep: number | null
  readonly events: readonly TaskEvent[]
  readonly endedReason: string | null
}

export interface TasksBackend {
  list(spaceId: string): Query<readonly TaskCard[]>
  waitingForYou(): Query<readonly TaskCard[]>
  detail(jobId: string): Query<TaskDetail>
  readonly pause: Mutation<string, void>
  readonly resume: Mutation<string, void>
  readonly cancel: Mutation<string, void>
  readonly confirm: Mutation<{ readonly jobId: string; readonly note?: string }, void>
}

export function taskEnded(status: TaskStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}
