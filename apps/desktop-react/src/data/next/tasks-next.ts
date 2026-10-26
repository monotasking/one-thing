import type { ContractClient } from '@onething/client-next/client-next-client'
import { jobContract, type JobCard, type JobContract } from '@onething/contract/job'
import type { JobState } from '@onething/contract/job-fold'
import type { JobWaitCondition, SealedJobRecord, Workflow, WorkflowNode } from '@onething/contract/job-records'
import { createMutation, createQuery, createQueryFamily, type Mutation, type Query, type QueryFamily } from '../kernel'
import type { TaskCard, TaskDetail, TaskEvent, TaskStatus, TaskStep, TaskStepKind, TaskStepState, TaskWaitingFor, TasksBackend } from '../tasks-backend'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **「任务」面的新后端那一套**(10-26;接缝 `../tasks-backend.ts`)。
 *
 *  · **列表**:`job.list({ spaceId })` 一页(最多 100 条,按最近更新排);状态是 waiting 的那几张再各问一次 `job.get`(只要最近一条
 *    记录)看它在等什么 —— 等你确认的要显眼,卡片上本来不带这一格;
 *  · **在等你确认的**:`job.list({ status: 'waiting' })`(所有工作区)再各问一次,留下等确认的 —— Dock 瓦的点与提醒读它;
 *  · **详情**:`job.get({ jobId, limit: 200 })`,把契约折好的状态摆成「几步 + 过程」(纯函数 `detailOf`,节点按图的先后排);
 *  · **动作**:`pause` / `resume` / `cancel` / `confirm`,按任务 id 记忙;成了先把答回来的卡片就地换进列表(不清屏),再后台对账;
 *  · **推送**:全局流的 `job` 帧(某个任务的账本又记了一条)→ 攒 50ms 一并对账:那几个任务的详情、所有列表、在等你确认的那一格;
 *    流重新接上那一拍 → 全部对账。第一次取数时才订,`close()` 退订、掐掉攒着的那一拍。
 */

export type NextTasksFeed = Pick<NextStream, 'onJob' | 'onReady'>

export interface NextTasksDeps {
  readonly job: () => Promise<ContractClient<JobContract>>
  readonly stream: () => NextTasksFeed
}

const DEFAULT_DEPS: NextTasksDeps = { job: () => nextApi(jobContract), stream: nextStream }

const LIST_LIMIT = 100
const DETAIL_RECORDS = 200
const COALESCE_MS = 50

export function waitingForOf(on: JobWaitCondition): TaskWaitingFor {
  if (on.kind === 'confirm') return 'confirm'
  return on.kind === 'inbox' ? 'event' : 'session'
}

export function stepKindOf(node: WorkflowNode): TaskStepKind {
  switch (node.kind) {
    case 'run':
      return 'session'
    case 'call':
      return 'model'
    case 'fanout':
      return 'branches'
    case 'wait':
      return node.on.kind === 'confirm' ? 'confirm' : node.on.kind === 'inbox' ? 'event' : 'sessionEvent'
  }
}

/** 图的节点按先后排:从 `start` 顺着 `next` 走;走不到的(图里有、链上没有)接在后面。 */
export function orderedNodes(workflow: Workflow): Array<[string, WorkflowNode]> {
  const out: Array<[string, WorkflowNode]> = []
  const seen = new Set<string>()
  for (let id: string | null = workflow.start; id !== null && !seen.has(id); ) {
    const node: WorkflowNode | undefined = workflow.nodes[id]
    if (!node) break
    seen.add(id)
    out.push([id, node])
    id = node.next
  }
  for (const [id, node] of Object.entries(workflow.nodes)) if (!seen.has(id)) out.push([id, node])
  return out
}

/** 一步的产出写成给人看的文字:字符串原样;几条分支的结果一条一段;别的按 JSON。没有为 null。 */
export function outputText(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.every((one) => typeof one === 'object' && one !== null && 'text' in one)) {
    return value.map((one) => {
      const branch = one as { modelId?: unknown; text?: unknown }
      return `${typeof branch.modelId === 'string' ? `${branch.modelId}:` : ''}${typeof branch.text === 'string' ? branch.text : ''}`
    }).join('\n\n')
  }
  return JSON.stringify(value, null, 2)
}

function stepStateOf(job: JobState, id: string): TaskStepState {
  if (job.waiting?.nodeId === id) return 'waiting'
  if (job.startedNode?.nodeId === id) return 'running'
  if (Object.prototype.hasOwnProperty.call(job.outputs, id)) return 'done'
  if (job.status === 'interrupted' && job.currentNodeId === id) return 'interrupted'
  if (job.lastEnded?.nodeId === id) {
    const outcome = job.lastEnded.outcome
    return outcome === 'completed' ? 'done' : outcome
  }
  return 'pending'
}

export function cardOf(card: JobCard, waitingFor: TaskWaitingFor | null): TaskCard {
  return { id: card.id, spaceId: card.spaceId, title: card.title, status: card.status as TaskStatus, waitingFor: card.status === 'waiting' ? waitingFor : null, updatedAt: card.updatedAt }
}

const ENDED_EVENT: Record<'completed' | 'failed' | 'cancelled' | 'interrupted', TaskEvent['kind']> = {
  completed: 'stepDone',
  failed: 'stepFailed',
  cancelled: 'stepCancelled',
  interrupted: 'stepInterrupted',
}

/** 账本记录 → 过程(按 seq 升序);第几步按图的先后数。 */
export function eventsOf(records: readonly SealedJobRecord[], order: ReadonlyMap<string, number>): TaskEvent[] {
  const stepOf = (nodeId: string): number | null => order.get(nodeId) ?? null
  const events: TaskEvent[] = []
  const push = (record: SealedJobRecord, kind: TaskEvent['kind'], step: number | null, extra: Partial<Pick<TaskEvent, 'waitingFor' | 'reason'>> = {}) =>
    events.push({ seq: record.seq, time: record.time, kind, step, waitingFor: extra.waitingFor ?? null, reason: extra.reason ?? null })
  for (const record of records) {
    switch (record.type) {
      case 'job/created':
        push(record, 'created', null)
        break
      case 'job/node-started':
        push(record, 'stepStarted', stepOf(record.data.nodeId))
        break
      case 'job/node-ended':
        push(record, ENDED_EVENT[record.data.outcome], stepOf(record.data.nodeId), { reason: record.data.reason ?? null })
        break
      case 'job/waiting':
        push(record, 'waiting', stepOf(record.data.nodeId), { waitingFor: waitingForOf(record.data.on) })
        break
      case 'job/woke':
        push(record, 'woke', stepOf(record.data.nodeId))
        break
      case 'job/paused':
        push(record, 'paused', null, { reason: record.data.reason ?? null })
        break
      case 'job/resumed':
        push(record, 'resumed', null)
        break
      case 'job/ended':
        push(record, record.data.outcome, null, { reason: record.data.reason ?? null })
        break
      default:
        break
    }
  }
  return events
}

/** 契约折好的状态 + 最近的记录 → 详情。 */
export function detailOf(job: JobState, records: readonly SealedJobRecord[]): TaskDetail {
  const nodes = job.workflow ? orderedNodes(job.workflow) : []
  const order = new Map(nodes.map(([id], index) => [id, index + 1] as const))
  const steps: TaskStep[] = nodes.map(([id, node]) => ({
    id,
    kind: stepKindOf(node),
    state: stepStateOf(job, id),
    output: outputText(job.outputs[id]),
    sessionId: job.sessions[id] ?? null,
  }))
  const waitingFor = job.waiting ? waitingForOf(job.waiting.on) : null
  return {
    card: { id: job.id, spaceId: job.spaceId, title: job.title, status: job.status, waitingFor: job.status === 'waiting' ? waitingFor : null, updatedAt: job.updatedAt },
    kind: job.workflowId,
    input: job.input,
    steps,
    currentStep: job.currentNodeId ? (order.get(job.currentNodeId) ?? null) : null,
    events: eventsOf(records, order),
    endedReason: job.endedReason,
  }
}

export class NextTasksBackend implements TasksBackend {
  readonly #deps: NextTasksDeps
  readonly #lists: QueryFamily<readonly TaskCard[]>
  readonly #details: QueryFamily<TaskDetail>
  readonly #waiting: Query<readonly TaskCard[]>
  readonly pause: Mutation<string, void>
  readonly resume: Mutation<string, void>
  readonly cancel: Mutation<string, void>
  readonly confirm: Mutation<{ readonly jobId: string; readonly note?: string }, void>
  #offs: Array<() => void> | undefined
  readonly #touched = new Set<string>()
  #flush: ReturnType<typeof setTimeout> | undefined

  constructor(deps: NextTasksDeps = DEFAULT_DEPS) {
    this.#deps = deps
    const waitingOf = async (api: ContractClient<JobContract>, card: JobCard): Promise<TaskWaitingFor | null> => {
      if (card.status !== 'waiting') return null
      const got = await api.queries.get({ jobId: card.id, limit: 1 }).catch(() => null)
      return got?.job.waiting ? waitingForOf(got.job.waiting.on) : null
    }
    this.#lists = createQueryFamily<readonly TaskCard[]>('tasks.next.list', async (ctx) => {
      this.#listen()
      const api = await deps.job()
      const page = await api.queries.list({ spaceId: ctx.key, limit: LIST_LIMIT })
      return Promise.all(page.items.map(async (card) => cardOf(card, await waitingOf(api, card))))
    })
    this.#waiting = createQuery<readonly TaskCard[]>('tasks.next.waiting', async () => {
      this.#listen()
      const api = await deps.job()
      const page = await api.queries.list({ status: 'waiting', limit: LIST_LIMIT })
      const cards = await Promise.all(page.items.map(async (card) => cardOf(card, await waitingOf(api, card))))
      return cards.filter((card) => card.waitingFor === 'confirm')
    })
    this.#details = createQueryFamily<TaskDetail>('tasks.next.detail', async (ctx) => {
      this.#listen()
      const got = await (await deps.job()).queries.get({ jobId: ctx.key, limit: DETAIL_RECORDS })
      return detailOf(got.job, got.records)
    })
    const act = (name: 'pause' | 'resume' | 'cancel') =>
      createMutation<string, void>(`tasks.next.${name}`, {
        key: (jobId) => jobId,
        run: async (jobId) => {
          const answered = await (await deps.job()).commands[name]({ jobId })
          this.#placeCard(answered.job)
        },
        settle: (_result, jobId) => this.#refresh(jobId),
      })
    this.pause = act('pause')
    this.resume = act('resume')
    this.cancel = act('cancel')
    this.confirm = createMutation('tasks.next.confirm', {
      key: (input) => input.jobId,
      run: async (input) => {
        const answered = await (await deps.job()).commands.confirm({ jobId: input.jobId, ...(input.note ? { note: input.note } : {}) })
        this.#placeCard(answered.job)
      },
      settle: (_result, input) => this.#refresh(input.jobId),
    })
  }

  list(spaceId: string): Query<readonly TaskCard[]> {
    return this.#lists.get(spaceId)
  }

  waitingForYou(): Query<readonly TaskCard[]> {
    return this.#waiting
  }

  detail(jobId: string): Query<TaskDetail> {
    return this.#details.get(jobId)
  }

  /** 动作答回来的卡片就地换进列表与详情(等的是什么由对账补上)。 */
  #placeCard(card: JobCard): void {
    const next = cardOf(card, null)
    for (const key of this.#lists.keys()) {
      this.#lists.get(key).patch((prev) => prev?.map((one) => (one.id === card.id ? { ...next, waitingFor: card.status === 'waiting' ? one.waitingFor : null } : one)))
    }
    this.#details.get(card.id).patch((prev) => prev && { ...prev, card: { ...prev.card, status: next.status, updatedAt: next.updatedAt, waitingFor: next.status === 'waiting' ? prev.card.waitingFor : null } })
    if (card.status !== 'waiting') this.#waiting.patch((prev) => prev?.filter((one) => one.id !== card.id))
  }

  #refresh(jobId?: string): void {
    if (jobId !== undefined) this.#details.invalidate(jobId)
    else this.#details.invalidate()
    this.#lists.invalidate()
    this.#waiting.invalidate()
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onJob((jobId) => {
        this.#touched.add(jobId)
        if (this.#flush !== undefined) return
        this.#flush = setTimeout(() => {
          this.#flush = undefined
          const touched = [...this.#touched]
          this.#touched.clear()
          for (const id of touched) this.#details.invalidate(id)
          this.#lists.invalidate()
          this.#waiting.invalidate()
        }, COALESCE_MS)
      }),
      stream.onReady(({ first }) => {
        if (!first) this.#refresh()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    clearTimeout(this.#flush)
    this.#flush = undefined
    this.#touched.clear()
    this.#lists.reset()
    this.#details.reset()
    this.#waiting.reset()
    for (const mutation of [this.pause, this.resume, this.cancel, this.confirm]) mutation.reset()
  }
}
