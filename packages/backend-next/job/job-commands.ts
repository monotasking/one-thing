import { randomUUID } from 'node:crypto'
import { ContractError } from '@onething/contract/contract-define'
import type { JobState, JobStatus } from '@onething/contract/job-fold'
import type { JobActor, Workflow, WorkflowNode } from '@onething/contract/job-records'
import type { Logger } from '@onething/backend-next/logging'
import type { Sessions } from '@onething/backend-next/session'
import type { Spaces } from '@onething/backend-next/space'
import type { JobIndex } from './job-index.js'
import type { JobInterpreter } from './job-interpreter.js'
import type { JobLedgers } from './job-ledger.js'
import { hasNode, validateWorkflow } from './job-workflow.js'

const PAUSABLE: ReadonlySet<JobStatus> = new Set(['running', 'waiting'])

const RESUMABLE: ReadonlySet<JobStatus> = new Set(['paused', 'interrupted'])

export interface JobStartOptions {
  readonly by: JobActor
  readonly spaceId: string
  readonly title?: string
  readonly dedupeKey?: string
}

export interface JobCommandsOptions {
  readonly ledgers: JobLedgers
  readonly index: JobIndex
  readonly interpreter: JobInterpreter
  readonly sessions: Sessions
  readonly spaces: Pick<Spaces, 'requireLive'>
  readonly log: Logger
}

export class JobCommands {
  private readonly keyedStarts = new Map<string, Promise<JobState>>()

  constructor(private readonly options: JobCommandsOptions) {}

  async start(workflow: Workflow, input: unknown, options: JobStartOptions): Promise<JobState> {
    const { dedupeKey } = options
    if (dedupeKey === undefined) return this.create(workflow, input, options)
    const slot = JSON.stringify([options.by, dedupeKey])
    const starting = this.keyedStarts.get(slot)
    if (starting !== undefined) return this.options.interpreter.state((await starting).id)
    const started = this.options.index.jobIdOfDedupeKey(options.by, dedupeKey)
    if (started !== null) return this.options.interpreter.state(started)
    const creating = this.create(workflow, input, options).finally(() => { this.keyedStarts.delete(slot) })
    this.keyedStarts.set(slot, creating)
    return creating
  }

  private async create(workflow: Workflow, input: unknown, options: JobStartOptions): Promise<JobState> {
    this.options.spaces.requireLive(options.spaceId)
    const problems = [...validateWorkflow(workflow), ...this.sessionProblems(workflow, options.spaceId)]
    if (problems.length > 0) throw new ContractError('WORKFLOW_INVALID', `Workflow ${workflow.id} 有问题:${problems.join(';')}`, { problems })
    const { ledgers } = this.options
    const jobId = randomUUID()
    await ledgers.create(jobId)
    const title = options.title ?? workflow.title
    await ledgers.append(jobId, { type: 'job/created', data: {
      workflowId: workflow.id,
      spaceId: options.spaceId,
      ...(title === undefined ? {} : { title }),
      sessionId: firstFixedSessionOf(workflow),
      ...(input === undefined ? {} : { input }),
      by: options.by,
      workflow,
      ...(options.dedupeKey === undefined ? {} : { dedupeKey: options.dedupeKey }),
    } })
    const state = await this.options.interpreter.state(jobId)
    this.continue(jobId)
    return state
  }

  async pause(jobId: string, by: JobActor): Promise<JobState> {
    return this.change(jobId, async (state) => {
      if (!PAUSABLE.has(state.status)) throw new ContractError('JOB_NOT_PAUSABLE', `Job ${jobId} 是 ${state.status},只有 running / waiting 的能暂停`)
      await this.options.ledgers.append(jobId, { type: 'job/paused', data: { by } })
    })
  }

  async resume(jobId: string, by: JobActor): Promise<JobState> {
    const state = await this.change(jobId, async (current) => {
      if (!RESUMABLE.has(current.status)) throw new ContractError('JOB_NOT_RESUMABLE', `Job ${jobId} 是 ${current.status},只有 paused / interrupted 的能恢复`)
      await this.options.ledgers.append(jobId, { type: 'job/resumed', data: { by } })
    })
    this.continue(jobId)
    return state
  }

  async cancel(jobId: string, by: JobActor, why?: string): Promise<JobState> {
    return this.change(jobId, async (state) => {
      if (state.endedAt !== null) throw new ContractError('JOB_NOT_CANCELLABLE', `Job ${jobId} 已经是 ${state.status},不能取消`)
      const reason = why ?? `被 ${by} 取消`
      const open = state.startedNode
      if (open !== null) await this.options.ledgers.append(jobId, { type: 'job/node-ended', data: { nodeId: open.nodeId, outcome: 'cancelled', reason } })
      await this.options.ledgers.append(jobId, { type: 'job/ended', data: { outcome: 'cancelled', reason } })
      await this.options.interpreter.release(jobId, open)
    })
  }

  async confirm(jobId: string, note: string | undefined): Promise<JobState> {
    const state = await this.change(jobId, async (current) => {
      const waiting = current.waiting
      if (current.endedAt !== null || waiting === null || waiting.on.kind !== 'confirm') throw new ContractError('JOB_NOT_WAITING_CONFIRM', `Job ${jobId} 现在没在等人确认(状态 ${current.status})`)
      await this.options.ledgers.append(jobId, { type: 'job/woke', data: { nodeId: waiting.nodeId, inboxSeq: null } })
      await this.options.ledgers.append(jobId, { type: 'job/node-ended', data: { nodeId: waiting.nodeId, outcome: 'completed', output: note ?? null } })
    })
    this.continue(jobId)
    return state
  }

  async requireJob(jobId: string): Promise<void> {
    if (!(await this.options.ledgers.has(jobId))) throw new ContractError('JOB_NOT_FOUND', `没有这个 Job:${jobId}`)
  }

  private async change(jobId: string, apply: (state: JobState) => Promise<void>): Promise<JobState> {
    await this.requireJob(jobId)
    const { interpreter } = this.options
    return this.options.ledgers.exclusive(jobId, async () => {
      await apply(await interpreter.state(jobId))
      return interpreter.state(jobId)
    })
  }

  private continue(jobId: string): void {
    this.options.interpreter.step(jobId).catch((err: unknown) => { this.options.log.warn('job step failed', { jobId, err }) })
  }

  private sessionProblems(workflow: Workflow, spaceId: string): string[] {
    const { sessions } = this.options
    const problems: string[] = []
    for (const [nodeId, node] of Object.entries(workflow.nodes)) {
      for (const sessionId of sessionsNamedBy(node)) {
        if (!sessions.exists(sessionId)) problems.push(`节点 ${nodeId} 写的会话 ${sessionId} 不存在`)
        else if (sessions.spaceOf(sessionId) !== spaceId) problems.push(`节点 ${nodeId} 写的会话 ${sessionId} 在空间 ${sessions.spaceOf(sessionId)},Job 在空间 ${spaceId}`)
      }
    }
    return problems
  }
}

function firstFixedSessionOf(workflow: Workflow): string | null {
  const visited = new Set<string>()
  let nodeId: string | null = workflow.start
  while (nodeId !== null && !visited.has(nodeId) && hasNode(workflow, nodeId)) {
    visited.add(nodeId)
    const node: WorkflowNode = workflow.nodes[nodeId]
    const sessionId = fixedSessionOf(node)
    if (sessionId !== null) return sessionId
    nodeId = node.next
  }
  return null
}

function sessionsNamedBy(node: WorkflowNode): string[] {
  if (node.kind === 'run') return 'id' in node.session ? [node.session.id] : node.session.create.parentSessionId === undefined ? [] : [node.session.create.parentSessionId]
  if (node.kind === 'fanout') return [node.session.id]
  if (node.kind === 'wait' && node.on.kind === 'ledger') return [node.on.sessionId]
  return []
}

function fixedSessionOf(node: WorkflowNode): string | null {
  if (node.kind === 'run' && 'id' in node.session) return node.session.id
  if (node.kind === 'fanout') return node.session.id
  return null
}
