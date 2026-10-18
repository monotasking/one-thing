import { randomUUID } from 'node:crypto'
import {
  INBOX_ARCHIVE_AFTER_DAYS, INBOX_LEDGER_VERSION,
  type InboxEventArchived, type InboxEventMissed, type InboxEventReceived, type InboxRecord, type SealedInboxRecord,
} from '@onething/contract/inbox-records'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { Ledger, Sealed, Storage } from '@onething/backend-next/storage'
import { archivableThrough, dedupeSlot, foldInbox, foldInboxRecord, isInboxEvent, type InboxFold } from './inbox-fold.js'

const DAY_MS = 24 * 60 * 60 * 1000

export type InboxListener = (record: SealedInboxRecord) => void

export interface InboxOptions {
  readonly clock: Clock
  readonly log: Logger
}

export class Inbox {
  private queue: Promise<unknown> = Promise.resolve()
  private readonly listeners = new Set<InboxListener>()

  private constructor(private readonly ledger: Ledger<InboxRecord>, private readonly fold: InboxFold, private readonly options: InboxOptions) {}

  static async open(storage: Storage, options: InboxOptions): Promise<Inbox> {
    const ledger = await storage.openLedger<InboxRecord>(storage.pathOf('inbox', 'ledger.jsonl'), { ledger: 'inbox', version: INBOX_LEDGER_VERSION })
    return new Inbox(ledger, foldInbox(await ledger.read()), options)
  }

  receive(source: string, kind: string, payload: unknown, options: { readonly dedupeKey?: string } = {}): Promise<Sealed<InboxEventReceived>> {
    const receivedAt = this.options.clock.now()
    return this.serial(async () => {
      const { dedupeKey } = options
      const existing = dedupeKey === undefined ? undefined : this.fold.dedupe.get(dedupeSlot(source, dedupeKey))
      if (existing !== undefined) return this.receivedRecord(existing)
      return this.append<InboxEventReceived>({ type: 'event/received', data: {
        id: randomUUID(), source, kind, payload, receivedAt, ...(dedupeKey === undefined ? {} : { dedupeKey }),
      } })
    })
  }

  missed(source: string, kind: string, dueAt: number, payload?: unknown): Promise<Sealed<InboxEventMissed>> {
    const noticedAt = this.options.clock.now()
    return this.serial(() => this.append<InboxEventMissed>({ type: 'event/missed', data: { source, kind, dueAt, noticedAt, ...(payload === undefined ? {} : { payload }) } }))
  }

  read(options: { readonly after?: number } = {}): Promise<SealedInboxRecord[]> {
    return this.serial(async () => {
      const { archivedThrough } = this.fold
      const records = await this.ledger.read(options)
      return records.filter((record) => !(isInboxEvent(record) && record.seq <= archivedThrough))
    })
  }

  get lastSeq(): number {
    return this.ledger.seq
  }

  onAppended(listener: InboxListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  archiveThrough(seq: number, now: number): Promise<Sealed<InboxEventArchived> | null> {
    return this.serial(async () => {
      const records = await this.ledger.read({ after: this.fold.archivedThrough })
      const throughSeq = archivableThrough(records, { seq, before: now - INBOX_ARCHIVE_AFTER_DAYS * DAY_MS })
      if (throughSeq === null) return null
      return this.append<InboxEventArchived>({ type: 'event/archived', data: { throughSeq, reason: 'all-waiters-passed' } })
    })
  }

  async close(): Promise<void> {
    await this.queue
    await this.ledger.close()
  }

  private async receivedRecord(seq: number): Promise<Sealed<InboxEventReceived>> {
    const [record] = await this.ledger.read({ after: seq - 1 })
    if (record?.type !== 'event/received') throw new Error(`收件账本第 ${seq} 条不是 event/received`)
    return record
  }

  private async append<R extends InboxRecord>(record: R): Promise<Sealed<R>> {
    const sealed = await this.ledger.appendSealed(record, { durable: true }) as Sealed<R>
    foldInboxRecord(this.fold, sealed)
    for (const listener of this.listeners) {
      try {
        listener(sealed)
      } catch (err) {
        this.options.log.warn('inbox listener failed', { type: sealed.type, seq: sealed.seq, err })
      }
    }
    return sealed
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task)
    this.queue = run.catch(() => undefined)
    return run
  }
}
