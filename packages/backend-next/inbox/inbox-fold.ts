import type { SealedInboxRecord } from '@onething/contract/inbox-records'

export type SealedInboxEvent = Extract<SealedInboxRecord, { readonly type: 'event/received' | 'event/missed' }>

export interface InboxFold {
  readonly archivedThrough: number
  readonly dedupe: ReadonlyMap<string, number>
}

export const EMPTY_INBOX_FOLD: InboxFold = { archivedThrough: 0, dedupe: new Map() }

export function dedupeSlot(source: string, dedupeKey: string): string {
  return JSON.stringify([source, dedupeKey])
}

export function isInboxEvent(record: SealedInboxRecord): record is SealedInboxEvent {
  return record.type === 'event/received' || record.type === 'event/missed'
}

export function eventTimeOf(record: SealedInboxEvent): number {
  return record.type === 'event/received' ? record.data.receivedAt : record.data.noticedAt
}

export function foldInbox(records: readonly SealedInboxRecord[], from: InboxFold = EMPTY_INBOX_FOLD): InboxFold {
  let archivedThrough = from.archivedThrough
  const dedupe = new Map(from.dedupe)
  for (const record of records) {
    if (record.type === 'event/archived' && record.data.throughSeq > archivedThrough) {
      archivedThrough = record.data.throughSeq
      for (const [slot, seq] of dedupe) {
        if (seq <= archivedThrough) dedupe.delete(slot)
      }
    }
    if (record.type === 'event/received' && record.data.dedupeKey !== undefined && record.seq > archivedThrough) {
      const slot = dedupeSlot(record.data.source, record.data.dedupeKey)
      if (!dedupe.has(slot)) dedupe.set(slot, record.seq)
    }
  }
  return { archivedThrough, dedupe }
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
