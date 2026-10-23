import type { JobActor, JobNodeKind, JobWaitCondition, SealedJobRecord, Workflow } from './job-records.js'
import { DEFAULT_SPACE_ID } from './spaces.js'

export type JobStatus = 'running' | 'waiting' | 'paused' | 'interrupted' | 'completed' | 'failed' | 'cancelled'

export const JOB_STATUSES = ['running', 'waiting', 'paused', 'interrupted', 'completed', 'failed', 'cancelled'] as const satisfies readonly JobStatus[]

export interface JobStartedNode {
  readonly nodeId: string
  readonly kind: JobNodeKind
  readonly runId: string | null
  readonly sessionId: string | null
  readonly runIds?: readonly string[]
  readonly branchIds?: readonly string[]
}

export interface JobWaitingNode {
  readonly nodeId: string
  readonly on: JobWaitCondition
  readonly afterSeq: number
}

export interface JobEndedNode {
  readonly nodeId: string
  readonly outcome: 'completed' | 'failed' | 'interrupted' | 'cancelled'
  readonly reason: string | null
}

export interface JobState {
  readonly id: string
  readonly spaceId: string
  readonly workflowId: string | null
  readonly workflow: Workflow | null
  readonly title: string | null
  readonly input: unknown
  readonly by: JobActor | null
  readonly dedupeKey: string | null
  readonly status: JobStatus
  readonly currentNodeId: string | null
  readonly startedNode: JobStartedNode | null
  readonly waiting: JobWaitingNode | null
  readonly lastEnded: JobEndedNode | null
  readonly resumeFrom: string | null
  readonly outputs: Readonly<Record<string, unknown>>
  readonly sessions: Readonly<Record<string, string>>
  readonly inboxCursor: number | null
  readonly createdAt: number | null
  readonly updatedAt: number | null
  readonly endedAt: number | null
  readonly endedReason: string | null
  readonly lastSeq: number
}

interface JobFacts {
  spaceId: string
  workflowId: string | null
  workflow: Workflow | null
  title: string | null
  input: unknown
  by: JobActor | null
  dedupeKey: string | null
  startedNode: JobStartedNode | null
  waiting: JobWaitingNode | null
  lastEnded: JobEndedNode | null
  interruptedNodeId: string | null
  resumeFrom: string | null
  paused: boolean
  outputs: Record<string, unknown>
  sessions: Record<string, string>
  inboxCursor: number | null
  createdAt: number | null
  updatedAt: number | null
  ended: { readonly outcome: 'completed' | 'failed' | 'cancelled'; readonly at: number; readonly reason: string | null } | null
  lastSeq: number
}

export function foldJob(jobId: string, records: readonly SealedJobRecord[]): JobState {
  const facts: JobFacts = {
    spaceId: DEFAULT_SPACE_ID, workflowId: null, workflow: null, title: null, input: undefined, by: null, dedupeKey: null,
    startedNode: null, waiting: null, lastEnded: null, interruptedNodeId: null, resumeFrom: null, paused: false,
    outputs: {}, sessions: {}, inboxCursor: null, createdAt: null, updatedAt: null, ended: null, lastSeq: 0,
  }
  for (const record of records) {
    applyRecord(facts, record)
    facts.updatedAt = record.time
    facts.lastSeq = record.seq
  }
  const status = statusOf(facts)
  return {
    id: jobId,
    spaceId: facts.spaceId,
    workflowId: facts.workflowId,
    workflow: facts.workflow,
    title: facts.title,
    input: facts.input,
    by: facts.by,
    dedupeKey: facts.dedupeKey,
    status,
    currentNodeId: facts.startedNode?.nodeId ?? (status === 'interrupted' ? facts.interruptedNodeId : null),
    startedNode: facts.startedNode,
    waiting: facts.waiting,
    lastEnded: facts.lastEnded,
    resumeFrom: facts.resumeFrom,
    outputs: facts.outputs,
    sessions: facts.sessions,
    inboxCursor: facts.inboxCursor,
    createdAt: facts.createdAt,
    updatedAt: facts.updatedAt,
    endedAt: facts.ended?.at ?? null,
    endedReason: facts.ended?.reason ?? null,
    lastSeq: facts.lastSeq,
  }
}

function applyRecord(facts: JobFacts, record: SealedJobRecord): void {
  switch (record.type) {
    case 'ledger/opened':
      return
    case 'job/created':
      facts.spaceId = record.data.spaceId ?? DEFAULT_SPACE_ID
      facts.workflowId = record.data.workflowId
      facts.workflow = record.data.workflow ?? null
      facts.title = record.data.title ?? record.data.workflow?.title ?? null
      facts.input = record.data.input
      facts.by = record.data.by
      facts.dedupeKey = record.data.dedupeKey ?? null
      facts.createdAt = record.time
      return
    case 'job/node-started':
      facts.startedNode = {
        nodeId: record.data.nodeId, kind: record.data.kind, runId: record.data.runId, sessionId: record.data.sessionId ?? null,
        ...(record.data.runIds === undefined ? {} : { runIds: record.data.runIds }),
        ...(record.data.branchIds === undefined ? {} : { branchIds: record.data.branchIds }),
      }
      facts.waiting = null
      facts.interruptedNodeId = null
      facts.resumeFrom = null
      if (record.data.sessionId !== undefined) facts.sessions = { ...facts.sessions, [record.data.nodeId]: record.data.sessionId }
      return
    case 'job/waiting':
      facts.waiting = { nodeId: record.data.nodeId, on: record.data.on, afterSeq: record.data.afterSeq ?? 0 }
      if (record.data.on.kind === 'inbox') facts.inboxCursor = record.data.afterSeq ?? 0
      return
    case 'job/woke':
      facts.waiting = null
      if (record.data.inboxSeq !== null) facts.inboxCursor = record.data.inboxSeq
      return
    case 'job/node-ended':
      facts.startedNode = null
      facts.waiting = null
      facts.lastEnded = { nodeId: record.data.nodeId, outcome: record.data.outcome, reason: record.data.reason ?? null }
      facts.interruptedNodeId = record.data.outcome === 'interrupted' ? record.data.nodeId : null
      if (record.data.outcome === 'completed') facts.outputs = { ...facts.outputs, [record.data.nodeId]: record.data.output ?? null }
      return
    case 'job/paused':
      facts.paused = true
      return
    case 'job/resumed':
      facts.paused = false
      if (facts.interruptedNodeId !== null) facts.resumeFrom = facts.interruptedNodeId
      facts.interruptedNodeId = null
      return
    case 'job/ended':
      facts.ended = { outcome: record.data.outcome, at: record.time, reason: record.data.reason ?? null }
      return
  }
}

function statusOf(facts: JobFacts): JobStatus {
  if (facts.ended !== null) return facts.ended.outcome
  if (facts.paused) return 'paused'
  if (facts.waiting !== null) return 'waiting'
  if (facts.startedNode !== null) return 'running'
  if (facts.interruptedNodeId !== null) return 'interrupted'
  return 'running'
}
