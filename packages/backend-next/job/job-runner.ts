import { ContractError } from '@onething/contract/contract-define'
import type { JobCard } from '@onething/contract/job'
import { foldJob, type JobState, type JobStatus } from '@onething/contract/job-fold'
import type { SealedJobRecord } from '@onething/contract/job-records'
import { clampPageLimit, type Page } from '@onething/contract/shapes'
import type { Clock } from '@onething/backend-next/clock'
import type { Inbox } from '@onething/backend-next/inbox'
import type { Logger } from '@onething/backend-next/logging'
import type { ModelCalls } from '@onething/backend-next/provider-call'
import type { Sessions } from '@onething/backend-next/session'
import type { Spaces } from '@onething/backend-next/space'
import type { Storage } from '@onething/backend-next/storage'
import { JobCommands } from './job-commands.js'
import { JobIndex, isEndedStatus, jobCardOf, jobRowOf } from './job-index.js'
import { JobInterpreter } from './job-interpreter.js'
import { JobLedgers, type JobAppended } from './job-ledger.js'

export const JOB_RECENT_RECORDS_DEFAULT = 50

export interface JobRunnerOptions {
  readonly storage: Storage
  readonly sessions: Sessions
  readonly spaces: Pick<Spaces, 'requireLive'>
  readonly inbox: Inbox
  readonly models: ModelCalls
  readonly defaults: { readonly providerId: string; readonly modelId: string }
  readonly clock: Clock
  readonly log: Logger
}

export interface JobRecordAppended {
  readonly jobId: string
  readonly record: SealedJobRecord
}

export interface JobDetail {
  readonly job: JobState
  readonly records: readonly SealedJobRecord[]
}

export class JobRunner {
  readonly commands: JobCommands
  private readonly interpreter: JobInterpreter
  private readonly unsubscribe: Array<() => void> = []
  private readonly listeners = new Set<(info: JobRecordAppended) => void>()

  private constructor(
    private readonly options: JobRunnerOptions,
    private readonly ledgers: JobLedgers,
    private readonly index: JobIndex,
    private readonly unfinishedAtOpen: readonly string[],
  ) {
    const { sessions, inbox, models, defaults, log } = options
    this.interpreter = new JobInterpreter({ ledgers, sessions, inbox, models, defaults, log })
    this.commands = new JobCommands({ ledgers, index, interpreter: this.interpreter, sessions, spaces: options.spaces, log })
    this.unsubscribe.push(
      ledgers.onAppended((info) => this.onJobAppended(info)),
      sessions.onAppended((info) => { if (info.inherited !== true) this.interpreter.onSessionRecord(info.sessionId, info.record) }),
      inbox.onAppended((record) => { this.interpreter.onInboxRecord(record) }),
    )
  }

  static async open(options: JobRunnerOptions): Promise<JobRunner> {
    const ledgers = new JobLedgers(options.storage, options.log)
    const index = await JobIndex.load(options.storage, ledgers)
    await index.reconcile()
    const unfinished = index.list().filter((row) => !isEndedStatus(row.status)).map((row) => row.id)
    return new JobRunner(options, ledgers, index, unfinished)
  }

  async recoverAll(): Promise<void> {
    for (const jobId of this.unfinishedAtOpen) {
      try {
        await this.interpreter.recover(jobId)
      } catch (err) {
        this.options.log.warn('job recovery failed', { jobId, err })
      }
    }
  }

  exists(jobId: string): boolean {
    return this.index.get(jobId) !== null
  }

  unfinished(): readonly string[] {
    return this.index.list().filter((row) => !isEndedStatus(row.status)).map((row) => row.id)
  }

  async get(jobId: string, limit?: number): Promise<JobDetail> {
    await this.commands.requireJob(jobId)
    const records = await this.ledgers.read(jobId)
    return { job: foldJob(jobId, records), records: records.slice(-clampPageLimit(limit ?? JOB_RECENT_RECORDS_DEFAULT)) }
  }

  list(input: { readonly cursor?: string; readonly limit?: number; readonly status?: JobStatus; readonly spaceId?: string } = {}): Page<JobCard> {
    const limit = clampPageLimit(input.limit)
    const rows = this.index.list().filter((row) => (input.status === undefined || row.status === input.status) && (input.spaceId === undefined || row.spaceId === input.spaceId))
    const start = input.cursor === undefined ? 0 : Math.max(0, rows.findIndex((row) => row.id === input.cursor) + 1)
    const slice = rows.slice(start, start + limit)
    return { items: slice.map(jobCardOf), nextCursor: start + limit < rows.length ? slice[slice.length - 1].id : null }
  }

  async deleteSpace(spaceId: string): Promise<void> {
    for (const row of this.index.list()) {
      if (row.spaceId !== spaceId || isEndedStatus(row.status)) continue
      await this.commands.cancel(row.id, 'user', `空间 ${spaceId} 删了,Job 跟着取消`).catch((err: unknown) => {
        if (!(err instanceof ContractError && err.code === 'JOB_NOT_CANCELLABLE')) throw err
      })
    }
  }

  onAppended(listener: (info: JobRecordAppended) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async dispose(): Promise<void> {
    for (const off of this.unsubscribe.splice(0)) off()
    this.interpreter.dispose()
    await this.ledgers.close()
  }

  private async onJobAppended(info: JobAppended): Promise<void> {
    const state = foldJob(info.jobId, await this.ledgers.read(info.jobId))
    await this.index.update(jobRowOf(state, info.byteLength))
    if (info.record.type === 'job/ended') await this.archiveInbox()
    for (const listener of this.listeners) {
      try {
        listener({ jobId: info.jobId, record: info.record })
      } catch (err) {
        this.options.log.warn('job listener failed', { jobId: info.jobId, type: info.record.type, err })
      }
    }
  }

  private async archiveInbox(): Promise<void> {
    const cursors = this.index.list().flatMap((row) => (!isEndedStatus(row.status) && row.inboxCursor !== null ? [row.inboxCursor] : []))
    const through = cursors.length > 0 ? Math.min(...cursors) : this.options.inbox.lastSeq
    await this.options.inbox.archiveThrough(through, this.options.clock.now())
  }
}
