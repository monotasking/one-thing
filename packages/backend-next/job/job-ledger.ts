import { promises as fs } from 'node:fs'
import { JOB_LEDGER_VERSION, type JobRecord, type SealedJobRecord } from '@onething/contract/job-records'
import type { Logger } from '@onething/backend-next/logging'
import type { Ledger, Storage } from '@onething/backend-next/storage'

const JOB_ID_PATTERN = /^[A-Za-z0-9_-]+$/

export interface JobAppended {
  readonly jobId: string
  readonly record: SealedJobRecord
  readonly byteLength: number
}

export type JobLedgerListener = (info: JobAppended) => void | Promise<void>

export class JobLedgers {
  private readonly open_ = new Map<string, Promise<Ledger<JobRecord>>>()
  private readonly locks = new Map<string, Promise<unknown>>()
  private readonly listeners = new Set<JobLedgerListener>()
  private closed = false

  constructor(private readonly storage: Storage, private readonly log: Logger) {}

  fileOf(jobId: string): string {
    return this.storage.pathOf('jobs', jobId, 'ledger.jsonl')
  }

  async ids(): Promise<string[]> {
    const names = await fs.readdir(this.storage.pathOf('jobs')).catch(() => [])
    return names.filter((name) => JOB_ID_PATTERN.test(name)).sort()
  }

  async has(jobId: string): Promise<boolean> {
    if (!JOB_ID_PATTERN.test(jobId)) return false
    if (this.open_.has(jobId)) return true
    return fs.stat(this.fileOf(jobId)).then((stat) => stat.isFile(), () => false)
  }

  async create(jobId: string): Promise<void> {
    if (!JOB_ID_PATTERN.test(jobId)) throw new Error(`Job id 只许字母、数字、- 与 _:${jobId}`)
    if (await this.has(jobId)) throw new Error(`Job ${jobId} 已经有账本了`)
    const ledger = await this.ledgerOf(jobId)
    const [opened] = await ledger.read()
    await this.notify({ jobId, record: opened, byteLength: ledger.length })
  }

  async read(jobId: string): Promise<SealedJobRecord[]> {
    return (await this.ledgerOf(jobId)).read()
  }

  async append(jobId: string, record: JobRecord): Promise<SealedJobRecord> {
    const ledger = await this.ledgerOf(jobId)
    const sealed = await ledger.appendSealed(record, { durable: true })
    await this.notify({ jobId, record: sealed, byteLength: ledger.length })
    return sealed
  }

  exclusive<T>(jobId: string, task: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(jobId) ?? Promise.resolve()).then(() => {
      if (this.closed) throw new Error(`Job 账本已关闭:${jobId}`)
      return task()
    })
    this.locks.set(jobId, run.catch(() => undefined))
    return run
  }

  onAppended(listener: JobLedgerListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async close(): Promise<void> {
    await Promise.all(this.locks.values())
    this.closed = true
    for (const pending of this.open_.values()) await (await pending).close()
    this.open_.clear()
  }

  private ledgerOf(jobId: string): Promise<Ledger<JobRecord>> {
    const existing = this.open_.get(jobId)
    if (existing !== undefined) return existing
    const opening = this.storage.openLedger<JobRecord>(this.fileOf(jobId), { ledger: 'job', version: JOB_LEDGER_VERSION, id: jobId })
    this.open_.set(jobId, opening)
    opening.catch(() => { this.open_.delete(jobId) })
    return opening
  }

  private async notify(info: JobAppended): Promise<void> {
    for (const listener of this.listeners) {
      try {
        await listener(info)
      } catch (err) {
        this.log.warn('job ledger listener failed', { jobId: info.jobId, type: info.record.type, err })
      }
    }
  }
}
