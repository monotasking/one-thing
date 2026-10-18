import type { SealedInboxRecord } from '@onething/contract/inbox-records'

export type SealedInboxEvent = Extract<SealedInboxRecord, { readonly type: 'event/received' | 'event/missed' }>

export interface InboxFold {
  archivedThrough: number
  readonly dedupe: Map<string, number>
}

export function dedupeSlot(source: string, dedupeKey: string): string {
  return JSON.stringify([source, dedupeKey])
}

export function isInboxEvent(record: SealedInboxRecord): record is SealedInboxEvent {
  return record.type === 'event/received' || record.type === 'event/missed'
}

export function eventTimeOf(record: SealedInboxEvent): number {
  return record.type === 'event/received' ? record.data.receivedAt : record.data.noticedAt
}

export function foldInbox(records: readonly SealedInboxRecord[]): InboxFold {
  const fold: InboxFold = { archivedThrough: 0, dedupe: new Map() }
  for (const record of records) foldInboxRecord(fold, record)
  return fold
}

export function foldInboxRecord(fold: InboxFold, record: SealedInboxRecord): void {
  if (record.type === 'event/archived' && record.data.throughSeq > fold.archivedThrough) {
    fold.archivedThrough = record.data.throughSeq
    for (const [slot, seq] of fold.dedupe) {
      if (seq > fold.archivedThrough) break
      fold.dedupe.delete(slot)
    }
  }
  if (record.type === 'event/received' && record.data.dedupeKey !== undefined && record.seq > fold.archivedThrough) {
    const slot = dedupeSlot(record.data.source, record.data.dedupeKey)
    if (!fold.dedupe.has(slot)) fold.dedupe.set(slot, record.seq)
  }
}

export function archivableThrough(records: readonly SealedInboxRecord[], limits: { readonly seq: number; readonly before: number }): number | null {
  let through: number | null = null
  for (const record of records) {
    if (record.seq > limits.seq) break
    if (!isInboxEvent(record)) continue
    if (eventTimeOf(record) >= limits.before) break
    through = record.seq
  }
  return through
}
