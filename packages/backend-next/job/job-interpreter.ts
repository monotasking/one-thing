import { randomUUID } from 'node:crypto'
import { foldJob, type JobState, type JobStartedNode, type JobWaitingNode } from '@onething/contract/job-fold'
import type { FanoutBranchOutput, JobNodeEnded, JobWaitCondition, WorkflowCallNode, WorkflowFanoutNode, WorkflowFanoutRun, WorkflowRunNode, WorkflowWaitNode } from '@onething/contract/job-records'
import type { SealedInboxRecord } from '@onething/contract/inbox-records'
import { messagesOnBranch } from '@onething/contract/session-branch'
import { ROOT_BRANCH_ID, type RunEnd, type SealedSessionRecord } from '@onething/contract/session-records'
import { contentText } from '@onething/contract/session-turns'
import type { Inbox } from '@onething/backend-next/inbox'
import type { Logger } from '@onething/backend-next/logging'
import type { ModelCalls } from '@onething/backend-next/provider-call'
import { RunRejectedError, SessionBusyError, type Session, type Sessions } from '@onething/backend-next/session'
import type { JobLedgers } from './job-ledger.js'
import { hasNode, renderTemplate, type TemplateValues } from './job-workflow.js'

const JOB_INTERRUPTED_REASON = '后端重启时这个节点没有收场'

type JobNextStep =
  | { readonly kind: 'idle' }
  | { readonly kind: 'start'; readonly nodeId: string }
  | { readonly kind: 'end'; readonly outcome: 'completed' | 'failed' | 'cancelled'; readonly reason?: string }

type JobWatch =
  | { readonly kind: 'run'; readonly sessionId: string; readonly runId: string }
  | { readonly kind: 'fanout'; readonly sessionId: string; readonly runIds: readonly string[] }
  | { readonly kind: 'wait'; readonly on: Exclude<JobWaitCondition, { readonly kind: 'confirm' }> }

interface FanoutBranch {
  readonly branchId: string
  readonly runId: string
  readonly text: string
  readonly run: WorkflowFanoutRun
}

type FanoutStarted = { readonly kind: 'fanout'; readonly nodeId: string; readonly sessionId: string; readonly fromMessageId: string | null; readonly branches: readonly FanoutBranch[] }

type StartedNode =
  | { readonly kind: 'run'; readonly nodeId: string; readonly sessionId: string; readonly runId: string; readonly text: string }
  | { readonly kind: 'call'; readonly spaceId: string; readonly nodeId: string; readonly node: WorkflowCallNode; readonly prompt: string }
  | FanoutStarted
  | { readonly kind: 'wait' }
  | { readonly kind: 'advanced' }

type RunEnding = Extract<SealedSessionRecord, { readonly type: 'run/end' | 'run/rejected' }>

type RunStartRecord = Extract<SealedSessionRecord, { readonly type: 'run/start' }>

type SendOutcome = 'sent' | 'busy' | 'stale' | 'failed'

export interface JobInterpreterOptions {
  readonly ledgers: JobLedgers
  readonly sessions: Sessions
  readonly inbox: Inbox
  readonly models: ModelCalls
  readonly defaults: { readonly providerId: string; readonly modelId: string }
  readonly log: Logger
}

function nextStepOf(state: JobState): JobNextStep {
  const workflow = state.workflow
  if (state.status !== 'running' || state.startedNode !== null || workflow === null) return { kind: 'idle' }
  if (state.resumeFrom !== null) return { kind: 'start', nodeId: state.resumeFrom }
  const last = state.lastEnded
  if (last === null) return { kind: 'start', nodeId: workflow.start }
  if (last.outcome === 'failed') return { kind: 'end', outcome: 'failed', reason: `节点 ${last.nodeId} 失败:${last.reason ?? '没有原因'}` }
  if (last.outcome === 'interrupted') return { kind: 'idle' }
  if (last.outcome === 'cancelled') return { kind: 'end', outcome: 'cancelled', reason: last.reason ?? `节点 ${last.nodeId} 被取消` }
  const next = hasNode(workflow, last.nodeId) ? workflow.nodes[last.nodeId].next : null
  return next === null ? { kind: 'end', outcome: 'completed' } : { kind: 'start', nodeId: next }
}

function nodeEndedOfRun(nodeId: string, ending: RunEnding, records: readonly SealedSessionRecord[]): JobNodeEnded['data'] {
  if (ending.type === 'run/rejected') return { nodeId, outcome: 'failed', reason: `这一轮被 ${ending.data.by} 拒发:${ending.data.reason}` }
  if (isInterruption(ending.data)) return { nodeId, outcome: 'interrupted', reason: JOB_INTERRUPTED_REASON }
  if (ending.data.outcome === 'completed') return { nodeId, outcome: 'completed', output: lastAssistantText(records, ending.data.runId) }
  if (ending.data.outcome === 'aborted') return { nodeId, outcome: 'failed', reason: `这一轮被 ${ending.data.by ?? 'user'} 中止` }
  return { nodeId, outcome: 'failed', reason: ending.data.error?.message ?? '这一轮失败了' }
}

function isInterruption(data: RunEnd['data']): boolean {
  return (data.outcome === 'failed' && data.error?.name === 'Interrupted') || (data.outcome === 'aborted' && data.by === 'system')
}

function lastAssistantText(records: readonly SealedSessionRecord[], runId: string): string | null {
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i]
    if (record.type === 'part/end' && record.data.runId === runId && record.data.kind === 'text') return contentText(record.data.content)
  }
  return null
}

function runEndingOf(records: readonly SealedSessionRecord[], runId: string): RunEnding | null {
  return records.find((record): record is RunEnding => (record.type === 'run/end' || record.type === 'run/rejected') && record.data.runId === runId) ?? null
}

function runStartOf(records: readonly SealedSessionRecord[], runId: string): RunStartRecord | null {
  return records.find((record): record is RunStartRecord => record.type === 'run/start' && record.data.runId === runId) ?? null
}

function fanoutEndingOf(node: JobStartedNode, records: readonly SealedSessionRecord[]): JobNodeEnded['data'] | null {
  const branchIds = node.branchIds ?? []
  const branches: Array<{ readonly ended: JobNodeEnded['data']; readonly output: FanoutBranchOutput }> = []
  for (const [index, runId] of (node.runIds ?? []).entries()) {
    const start = runStartOf(records, runId)
    const ending = runEndingOf(records, runId)
    if (start === null || ending === null) return null
    branches.push({
      ended: nodeEndedOfRun(node.nodeId, ending, records),
      output: { branchId: branchIds[index], providerId: start.data.providerId, modelId: start.data.modelId, text: lastAssistantText(records, runId) },
    })
  }
  if (branches.some((branch) => branch.ended.outcome === 'interrupted')) return { nodeId: node.nodeId, outcome: 'interrupted', reason: JOB_INTERRUPTED_REASON }
  const failed = branches.find((branch) => branch.ended.outcome === 'failed')
  if (failed !== undefined) return { nodeId: node.nodeId, outcome: 'failed', reason: `分支 ${failed.output.branchId}(${failed.output.providerId}/${failed.output.modelId})失败:${failed.ended.reason ?? '没有原因'}` }
  return { nodeId: node.nodeId, outcome: 'completed', output: branches.map((branch) => branch.output) }
}

function runsOf(node: JobStartedNode): Array<{ readonly branchId: string; readonly runId: string }> {
  if (node.kind === 'run') return node.runId === null ? [] : [{ branchId: ROOT_BRANCH_ID, runId: node.runId }]
  const branchIds = node.branchIds ?? []
  return (node.runIds ?? []).map((runId, index) => ({ branchId: branchIds[index], runId }))
}

function isCurrentFanout(state: JobState, started: FanoutStarted): boolean {
  const runIds = state.startedNode?.runIds ?? []
  return state.endedAt === null && state.startedNode?.nodeId === started.nodeId
    && runIds.length === started.branches.length && started.branches.every((branch, index) => runIds[index] === branch.runId)
}

function endsRun(record: SealedSessionRecord, runId: string): boolean {
  return (record.type === 'run/end' || record.type === 'run/rejected') && record.data.runId === runId
}

function matchesInbox(on: Extract<JobWaitCondition, { readonly kind: 'inbox' }>, record: SealedInboxRecord): boolean {
  return record.type === 'event/received' && (on.source === undefined || on.source === record.data.source) && (on.eventKind === undefined || on.eventKind === record.data.kind)
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export class JobInterpreter {
  private readonly watches = new Map<string, JobWatch>()
  private readonly calls = new Map<string, AbortController>()
  private disposed = false

  constructor(private readonly options: JobInterpreterOptions) {}

  async state(jobId: string): Promise<JobState> {
    return foldJob(jobId, await this.options.ledgers.read(jobId))
  }

  async step(jobId: string): Promise<void> {
    for (;;) {
      if (this.disposed) return
      const started = await this.options.ledgers.exclusive(jobId, () => this.advance(jobId))
      if (started === null) return
      if (started.kind === 'advanced') continue
      if (started.kind === 'run') await this.sendRun(jobId, started)
      if (started.kind === 'fanout') await this.sendFanout(jobId, started)
      if (started.kind === 'call') await this.callModel(jobId, started)
      if (started.kind === 'wait') await this.checkWait(jobId)
      return
    }
  }

  async recover(jobId: string): Promise<void> {
    const waiting = await this.options.ledgers.exclusive(jobId, async () => {
      const state = await this.state(jobId)
      const node = state.startedNode
      if (state.endedAt !== null || node === null) return false
      if (node.kind === 'wait') {
        if (state.waiting !== null) {
          this.watchWait(jobId, state.waiting)
          return true
        }
        await this.endNode(jobId, { nodeId: node.nodeId, outcome: 'completed', output: null })
        return false
      }
      const ending = node.kind === 'fanout' ? await this.fanoutEndingFor(node) : await this.runEndingFor(node)
      await this.endNode(jobId, ending ?? { nodeId: node.nodeId, outcome: 'interrupted', reason: JOB_INTERRUPTED_REASON })
      return false
    })
    if (waiting) await this.checkWait(jobId)
    await this.step(jobId)
  }

  onSessionRecord(sessionId: string, record: SealedSessionRecord): void {
    for (const [jobId, watch] of this.watches) {
      if (watch.kind === 'run' && watch.sessionId === sessionId && endsRun(record, watch.runId)) this.guard(jobId, this.finishRun(jobId, watch.runId))
      if (watch.kind === 'fanout' && watch.sessionId === sessionId && watch.runIds.some((runId) => endsRun(record, runId))) this.guard(jobId, this.finishFanout(jobId))
      if (watch.kind === 'wait' && watch.on.kind === 'ledger' && watch.on.sessionId === sessionId && watch.on.recordType === record.type) this.guard(jobId, this.checkWait(jobId))
    }
  }

  onInboxRecord(record: SealedInboxRecord): void {
    for (const [jobId, watch] of this.watches) {
      if (watch.kind === 'wait' && watch.on.kind === 'inbox' && matchesInbox(watch.on, record)) this.guard(jobId, this.checkWait(jobId))
    }
  }

  async release(jobId: string, startedNode: JobStartedNode | null): Promise<void> {
    this.watches.delete(jobId)
    this.calls.get(jobId)?.abort()
    this.calls.delete(jobId)
    if (startedNode === null || startedNode.sessionId === null || !this.options.sessions.exists(startedNode.sessionId)) return
    const runs = runsOf(startedNode)
    if (runs.length === 0) return
    const session = await this.options.sessions.open(startedNode.sessionId)
    for (const { branchId, runId } of runs) {
      if (session.inFlight(branchId)?.runId === runId) session.abort('system', branchId)
    }
  }

  dispose(): void {
    this.disposed = true
    this.watches.clear()
    for (const controller of this.calls.values()) controller.abort()
    this.calls.clear()
  }

  private async advance(jobId: string): Promise<StartedNode | null> {
    const state = await this.state(jobId)
    const next = nextStepOf(state)
    if (next.kind === 'idle') return null
    if (next.kind === 'end') {
      await this.options.ledgers.append(jobId, { type: 'job/ended', data: { outcome: next.outcome, ...(next.reason === undefined ? {} : { reason: next.reason }) } })
      return null
    }
    const workflow = state.workflow
    if (workflow === null || !hasNode(workflow, next.nodeId)) {
      await this.options.ledgers.append(jobId, { type: 'job/ended', data: { outcome: 'failed', reason: `节点 ${next.nodeId} 不在定义里` } })
      return null
    }
    const node = workflow.nodes[next.nodeId]
    const values = { input: state.input, outputs: state.outputs }
    if (node.kind === 'run') return this.startRun(jobId, state, next.nodeId, node, renderTemplate(node.message, values))
    if (node.kind === 'fanout') return this.startFanout(jobId, next.nodeId, node, values)
    if (node.kind === 'call') {
      await this.options.ledgers.append(jobId, { type: 'job/node-started', data: { nodeId: next.nodeId, kind: 'call', runId: null } })
      return { kind: 'call', spaceId: state.spaceId, nodeId: next.nodeId, node, prompt: renderTemplate(node.prompt, values) }
    }
    return this.startWait(jobId, next.nodeId, node)
  }

  private async startRun(jobId: string, state: JobState, nodeId: string, node: WorkflowRunNode, text: string): Promise<StartedNode> {
    const runId = randomUUID()
    let sessionId: string
    try {
      sessionId = await this.sessionFor(state, nodeId, node)
    } catch (err) {
      await this.options.ledgers.append(jobId, { type: 'job/node-started', data: { nodeId, kind: 'run', runId } })
      await this.endNode(jobId, { nodeId, outcome: 'failed', reason: messageOf(err) })
      return { kind: 'advanced' }
    }
    await this.options.ledgers.append(jobId, { type: 'job/node-started', data: { nodeId, kind: 'run', runId, sessionId } })
    this.watches.set(jobId, { kind: 'run', sessionId, runId })
    return { kind: 'run', nodeId, sessionId, runId, text }
  }

  private async sessionFor(state: JobState, nodeId: string, node: WorkflowRunNode): Promise<string> {
    const { sessions } = this.options
    if ('id' in node.session) {
      if (!sessions.exists(node.session.id)) throw new Error(`会话 ${node.session.id} 不存在`)
      return node.session.id
    }
    const previous = Object.hasOwn(state.sessions, nodeId) ? state.sessions[nodeId] : undefined
    if (previous !== undefined && sessions.exists(previous)) return previous
    const { create } = node.session
    const session = await sessions.create({
      kind: create.kind,
      spaceId: state.spaceId,
      ...(create.workdir === undefined ? {} : { workdir: create.workdir }),
      ...(create.parentSessionId === undefined ? {} : { parentSessionId: create.parentSessionId }),
      ...(create.title === undefined ? {} : { title: create.title }),
    })
    return session.id
  }

  private async startFanout(jobId: string, nodeId: string, node: WorkflowFanoutNode, values: TemplateValues): Promise<StartedNode> {
    const sessionId = node.session.id
    const branches = node.runs.map((run): FanoutBranch => ({ branchId: randomUUID(), runId: randomUUID(), text: renderTemplate(run.message, values), run }))
    let fromMessageId: string | null
    try {
      fromMessageId = await this.forkPointOf(sessionId, node.from ?? 'latest')
    } catch (err) {
      await this.options.ledgers.append(jobId, { type: 'job/node-started', data: { nodeId, kind: 'fanout', runId: null, sessionId } })
      await this.endNode(jobId, { nodeId, outcome: 'failed', reason: messageOf(err) })
      return { kind: 'advanced' }
    }
    const runIds = branches.map((branch) => branch.runId)
    await this.options.ledgers.append(jobId, { type: 'job/node-started', data: { nodeId, kind: 'fanout', runId: null, sessionId, runIds, branchIds: branches.map((branch) => branch.branchId) } })
    this.watches.set(jobId, { kind: 'fanout', sessionId, runIds })
    return { kind: 'fanout', nodeId, sessionId, fromMessageId, branches }
  }

  private async forkPointOf(sessionId: string, from: NonNullable<WorkflowFanoutNode['from']>): Promise<string | null> {
    if (!this.options.sessions.exists(sessionId)) throw new Error(`会话 ${sessionId} 不存在`)
    if (from !== 'latest') return from.messageId
    const latest = messagesOnBranch(await this.options.sessions.fold(sessionId), ROOT_BRANCH_ID).filter((message) => !message.deleted).at(-1)
    if (latest === undefined) throw new Error(`会话 ${sessionId} 的根分支还没有消息,没处分叉`)
    return latest.id
  }

  private async startWait(jobId: string, nodeId: string, node: WorkflowWaitNode): Promise<StartedNode> {
    await this.options.ledgers.append(jobId, { type: 'job/node-started', data: { nodeId, kind: 'wait', runId: null } })
    let afterSeq: number | undefined
    try {
      afterSeq = await this.positionOf(node.on)
    } catch (err) {
      await this.endNode(jobId, { nodeId, outcome: 'failed', reason: messageOf(err) })
      return { kind: 'advanced' }
    }
    await this.options.ledgers.append(jobId, { type: 'job/waiting', data: { nodeId, on: node.on, ...(afterSeq === undefined ? {} : { afterSeq }) } })
    this.watchWait(jobId, { nodeId, on: node.on, afterSeq: afterSeq ?? 0 })
    return { kind: 'wait' }
  }

  private async positionOf(on: JobWaitCondition): Promise<number | undefined> {
    if (on.kind === 'inbox') return this.options.inbox.lastSeq
    if (on.kind === 'ledger') {
      if (!this.options.sessions.exists(on.sessionId)) throw new Error(`要等的会话 ${on.sessionId} 不存在`)
      return (await this.options.sessions.fold(on.sessionId)).lastSeq
    }
    return undefined
  }

  private watchWait(jobId: string, waiting: JobWaitingNode): void {
    if (waiting.on.kind !== 'confirm') this.watches.set(jobId, { kind: 'wait', on: waiting.on })
  }

  private async sendRun(jobId: string, started: Extract<StartedNode, { readonly kind: 'run' }>): Promise<void> {
    for (;;) {
      let session: Session
      try {
        if (!this.options.sessions.exists(started.sessionId)) throw new Error(`会话 ${started.sessionId} 不存在`)
        session = await this.options.sessions.open(started.sessionId)
        await session.idle(ROOT_BRANCH_ID)
      } catch (err) {
        await this.failOpenNode(jobId, started.runId, messageOf(err))
        return
      }
      const outcome = await this.options.ledgers.exclusive(jobId, () => this.sendIfCurrent(jobId, session, started))
      if (outcome === 'busy') continue
      if (outcome === 'failed') await this.step(jobId)
      return
    }
  }

  private async sendIfCurrent(jobId: string, session: Session, started: Extract<StartedNode, { readonly kind: 'run' }>): Promise<SendOutcome> {
    const state = await this.state(jobId)
    if (state.endedAt !== null || state.startedNode?.runId !== started.runId) return 'stale'
    try {
      await session.send({ text: started.text, source: `job:${jobId}`, runId: started.runId })
      return 'sent'
    } catch (err) {
      if (err instanceof SessionBusyError) return 'busy'
      if (err instanceof RunRejectedError) return 'sent'
      await this.endNode(jobId, { nodeId: started.nodeId, outcome: 'failed', reason: messageOf(err) })
      return 'failed'
    }
  }

  private async sendFanout(jobId: string, started: FanoutStarted): Promise<void> {
    const outcome = await this.options.ledgers.exclusive(jobId, () => this.forkIfCurrent(jobId, started))
    if (outcome === 'failed') await this.step(jobId)
  }

  private async forkIfCurrent(jobId: string, started: FanoutStarted): Promise<SendOutcome> {
    if (!isCurrentFanout(await this.state(jobId), started)) return 'stale'
    let session: Session
    try {
      if (!this.options.sessions.exists(started.sessionId)) throw new Error(`会话 ${started.sessionId} 不存在`)
      session = await this.options.sessions.open(started.sessionId)
      for (const branch of started.branches) {
        await session.branch({ fromMessageId: started.fromMessageId, branchId: branch.branchId, ...(branch.run.title === undefined ? {} : { title: branch.run.title }) })
      }
    } catch (err) {
      await this.endNode(jobId, { nodeId: started.nodeId, outcome: 'failed', reason: messageOf(err) })
      return 'failed'
    }
    const sends = await Promise.allSettled(started.branches.map((branch) => session.send({
      text: branch.text, source: `job:${jobId}`, runId: branch.runId, branchId: branch.branchId,
      ...(branch.run.override === undefined ? {} : { override: branch.run.override }),
    })))
    const failure = sends.find((sent): sent is PromiseRejectedResult => sent.status === 'rejected' && !(sent.reason instanceof RunRejectedError))
    if (failure === undefined) return 'sent'
    for (const branch of started.branches) {
      if (session.inFlight(branch.branchId)?.runId === branch.runId) session.abort('system', branch.branchId)
    }
    await this.endNode(jobId, { nodeId: started.nodeId, outcome: 'failed', reason: messageOf(failure.reason) })
    return 'failed'
  }

  private async finishFanout(jobId: string): Promise<void> {
    const finished = await this.options.ledgers.exclusive(jobId, async () => {
      const state = await this.state(jobId)
      const node = state.startedNode
      if (state.endedAt !== null || node === null || node.kind !== 'fanout') return false
      const ending = await this.fanoutEndingFor(node)
      if (ending === null) return false
      await this.endNode(jobId, ending)
      return true
    })
    if (finished) await this.step(jobId)
  }

  private async fanoutEndingFor(node: JobStartedNode): Promise<JobNodeEnded['data'] | null> {
    if (node.sessionId === null || !this.options.sessions.exists(node.sessionId)) return null
    return fanoutEndingOf(node, await this.options.sessions.readLedger(node.sessionId))
  }

  private async failOpenNode(jobId: string, runId: string, reason: string): Promise<void> {
    const failed = await this.options.ledgers.exclusive(jobId, async () => {
      const state = await this.state(jobId)
      const node = state.startedNode
      if (state.endedAt !== null || node === null || node.runId !== runId) return false
      await this.endNode(jobId, { nodeId: node.nodeId, outcome: 'failed', reason })
      return true
    })
    if (failed) await this.step(jobId)
  }

  private async finishRun(jobId: string, runId: string): Promise<void> {
    const finished = await this.options.ledgers.exclusive(jobId, async () => {
      const state = await this.state(jobId)
      const node = state.startedNode
      if (state.endedAt !== null || node === null || node.runId !== runId) return false
      const ending = await this.runEndingFor(node)
      if (ending === null) return false
      await this.endNode(jobId, ending)
      return true
    })
    if (finished) await this.step(jobId)
  }

  private async runEndingFor(node: JobStartedNode): Promise<JobNodeEnded['data'] | null> {
    if (node.kind !== 'run' || node.runId === null || node.sessionId === null || !this.options.sessions.exists(node.sessionId)) return null
    const records = await this.options.sessions.readLedger(node.sessionId)
    const ending = runEndingOf(records, node.runId)
    return ending === null ? null : nodeEndedOfRun(node.nodeId, ending, records)
  }

  private async callModel(jobId: string, { spaceId, nodeId, node, prompt }: Extract<StartedNode, { readonly kind: 'call' }>): Promise<void> {
    const controller = new AbortController()
    this.calls.set(jobId, controller)
    let ended: JobNodeEnded['data']
    try {
      const completion = await this.options.models.complete({
        providerId: node.providerId ?? this.options.defaults.providerId,
        modelId: node.modelId ?? this.options.defaults.modelId,
        system: node.system ?? '',
        messages: [{ id: `${jobId}/${nodeId}`, role: 'user', content: [{ kind: 'text', text: prompt }] }],
        purpose: `job:${jobId}/${nodeId}`,
        signal: controller.signal,
      }, { sessionId: '', spaceId, runId: null, signal: controller.signal, log: this.options.log })
      ended = completion.finish === 'error' ? { nodeId, outcome: 'failed', reason: '模型答 finish = error' } : { nodeId, outcome: 'completed', output: completion.text }
    } catch (err) {
      ended = { nodeId, outcome: 'failed', reason: messageOf(err) }
    } finally {
      if (this.calls.get(jobId) === controller) this.calls.delete(jobId)
    }
    if (this.disposed || controller.signal.aborted) return
    const recorded = await this.options.ledgers.exclusive(jobId, async () => {
      const state = await this.state(jobId)
      if (state.endedAt !== null || state.startedNode?.nodeId !== nodeId || state.startedNode.kind !== 'call') return false
      await this.endNode(jobId, ended)
      return true
    })
    if (recorded) await this.step(jobId)
  }

  private async checkWait(jobId: string): Promise<void> {
    const woke = await this.options.ledgers.exclusive(jobId, async () => {
      const state = await this.state(jobId)
      const waiting = state.waiting
      if (state.endedAt !== null || waiting === null) return false
      const match = await this.matchOf(waiting)
      if (match === null) return false
      this.watches.delete(jobId)
      await this.options.ledgers.append(jobId, { type: 'job/woke', data: { nodeId: waiting.nodeId, inboxSeq: match.inboxSeq } })
      await this.options.ledgers.append(jobId, { type: 'job/node-ended', data: { nodeId: waiting.nodeId, outcome: 'completed', output: match.output } })
      return true
    })
    if (woke) await this.step(jobId)
  }

  private async matchOf(waiting: JobWaitingNode): Promise<{ readonly inboxSeq: number | null; readonly output: unknown } | null> {
    const { on } = waiting
    if (on.kind === 'inbox') {
      const event = (await this.options.inbox.read({ after: waiting.afterSeq })).find((record) => matchesInbox(on, record))
      return event?.type === 'event/received' ? { inboxSeq: event.seq, output: event.data.payload } : null
    }
    if (on.kind === 'ledger') {
      if (!this.options.sessions.exists(on.sessionId)) return null
      const record = (await this.options.sessions.readLedger(on.sessionId, { after: waiting.afterSeq })).find((r) => r.type === on.recordType)
      return record === undefined ? null : { inboxSeq: null, output: record.data }
    }
    return null
  }

  private async endNode(jobId: string, data: JobNodeEnded['data']): Promise<void> {
    this.watches.delete(jobId)
    await this.options.ledgers.append(jobId, { type: 'job/node-ended', data })
  }

  private guard(jobId: string, task: Promise<void>): void {
    task.catch((err: unknown) => {
      if (this.disposed) return
      this.options.log.warn('job step failed', { jobId, err })
    })
  }
}
