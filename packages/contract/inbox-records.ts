interface Rec<T extends string, D> {
  readonly type: T
  readonly data: D
}

export type InboxLedgerOpened = Rec<'ledger/opened', { readonly ledger: 'inbox'; readonly version: number }>

export type InboxEventReceived = Rec<'event/received', {
  readonly id: string
  readonly source: string
  readonly kind: string
  readonly payload: unknown
  readonly receivedAt: number
  readonly dedupeKey?: string
}>

export type InboxEventMissed = Rec<'event/missed', {
  readonly source: string
  readonly kind: string
  readonly dueAt: number
  readonly noticedAt: number
  readonly payload?: unknown
}>

export type InboxEventArchived = Rec<'event/archived', {
  readonly throughSeq: number
  readonly reason: 'all-waiters-passed'
}>

export type InboxRecord = InboxLedgerOpened | InboxEventReceived | InboxEventMissed | InboxEventArchived

export type SealedInboxRecord = InboxRecord & { readonly seq: number; readonly time: number }

export const INBOX_RECORD_TYPES = ['ledger/opened', 'event/received', 'event/missed', 'event/archived'] as const satisfies readonly InboxRecord['type'][]

export const INBOX_LEDGER_VERSION = 1

export const INBOX_ARCHIVE_AFTER_DAYS = 30
