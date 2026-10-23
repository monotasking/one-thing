import { promises as fs } from 'node:fs'
import type { JobCard } from '@onething/contract/job'
import { foldJob, type JobState, type JobStatus } from '@onething/contract/job-fold'
import type { JobActor, SealedJobRecord } from '@onething/contract/job-records'
import { parseLedgerText, type Storage } from '@onething/backend-next/storage'
import type { JobLedgers } from './job-ledger.js'

export interface JobIndexRow {
  readonly id: string
  readonly spaceId: string
  readonly title: string | null
  readonly by: JobActor | null
  readonly dedupeKey: string | null
  readonly status: JobStatus
  readonly currentNodeId: string | null
  readonly updatedAt: number | null
  readonly inboxCursor: number | null
  readonly lastSeq: number
  readonly byteLength: number
}

const JOB_INDEX_VERSION = 2

interface JobIndexFile {
  readonly version: typeof JOB_INDEX_VERSION
  readonly rows: Readonly<Record<string, JobIndexRow>>
}

const ENDED_STATUSES: ReadonlySet<JobStatus> = new Set(['completed', 'failed', 'cancelled'])

export function isEndedStatus(status: JobStatus): boolean {
  return ENDED_STATUSES.has(status)
}

export function jobCardOf(row: Pick<JobIndexRow, 'id' | 'spaceId' | 'title' | 'status' | 'currentNodeId' | 'updatedAt'>): JobCard {
  return { id: row.id, spaceId: row.spaceId, title: row.title, status: row.status, currentNodeId: row.currentNodeId, updatedAt: row.updatedAt }
}

export function jobRowOf(state: JobState, byteLength: number): JobIndexRow {
  return {
    id: state.id, spaceId: state.spaceId, title: state.title, by: state.by, dedupeKey: state.dedupeKey, status: state.status, currentNodeId: state.currentNodeId, updatedAt: state.updatedAt,
    inboxCursor: state.inboxCursor, lastSeq: state.lastSeq, byteLength,
  }
}

export class JobIndex {
  private rows: Record<string, JobIndexRow>
  private writing: Promise<void> = Promise.resolve()

  private constructor(private readonly storage: Storage, private readonly ledgers: JobLedgers, rows: Record<string, JobIndexRow>) {
    this.rows = rows
  }

  static async load(storage: Storage, ledgers: JobLedgers): Promise<JobIndex> {
    const parsed = await storage.readJson<JobIndexFile>(storage.pathOf('jobs-index.json'))
    const rows = parsed !== null && parsed.version === JOB_INDEX_VERSION ? { ...parsed.rows } : {}
    return new JobIndex(storage, ledgers, rows)
  }

  list(): JobIndexRow[] {
    return Object.values(this.rows).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.id.localeCompare(b.id))
  }

  get(jobId: string): JobIndexRow | null {
    return this.rows[jobId] ?? null
  }

  jobIdOfDedupeKey(by: JobActor, dedupeKey: string): string | null {
    return Object.values(this.rows).find((row) => row.by === by && row.dedupeKey === dedupeKey)?.id ?? null
  }

  async reconcile(): Promise<number> {
    let rescanned = 0
    const next: Record<string, JobIndexRow> = {}
    for (const id of await this.ledgers.ids()) {
      const file = this.ledgers.fileOf(id)
      const size = await fs.stat(file).then((stat) => stat.size, () => -1)
      if (size < 0) continue
      const row = this.rows[id]
      if (row !== undefined && row.byteLength === size) {
        next[id] = row
        continue
      }
      const { records, goodLength } = parseLedgerText(await fs.readFile(file, 'utf8'))
      next[id] = jobRowOf(foldJob(id, records as SealedJobRecord[]), goodLength)
      rescanned += 1
    }
    const changed = rescanned > 0 || Object.keys(next).length !== Object.keys(this.rows).length
    this.rows = next
    if (changed) await this.write()
    return rescanned
  }

  async update(row: JobIndexRow): Promise<void> {
    this.rows = { ...this.rows, [row.id]: row }
    await this.write()
  }

  private write(): Promise<void> {
    const snapshot: JobIndexFile = { version: JOB_INDEX_VERSION, rows: this.rows }
    this.writing = this.writing.then(() => this.storage.writeJson(this.storage.pathOf('jobs-index.json'), snapshot))
    return this.writing
  }
}
