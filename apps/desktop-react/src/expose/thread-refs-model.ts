import type { MessageRef } from '../content/message-refs'
import type { ProjectedToolCall } from '../content/model/segments'
import { notOpenedReason, threadMentionOf, threadModelOf } from '../content/tools/presenters/threads'
import type { ProjectedMessage } from '../data/chat-view-types'
import { runFaultTone } from '../data/run-fault'
import type { SidebarThreadRow, SidebarThreadStatus } from '../data/sessions-sidebar'

export type ThreadRefStatus = SidebarThreadStatus | 'opening' | 'unopened' | 'unknown'

export interface ThreadRefItem {
  readonly key: string
  readonly status: ThreadRefStatus
  readonly title: string | null
  readonly ordinal: number | null
  readonly row: SidebarThreadRow | null
  readonly model: string | null
  readonly reply: ProjectedMessage | null
  readonly unopened: { readonly why: 'refused' | 'cancelled' | 'failed'; readonly reason: string | null } | null
  readonly reopening: boolean
}

export type ThreadRefClass = 'needs' | 'moving' | 'idle' | 'completed'

const CLASS_OF: Readonly<Record<ThreadRefStatus, ThreadRefClass>> = {
  'waiting-approval': 'needs',
  blocked: 'needs',
  failed: 'needs',
  unopened: 'needs',
  opening: 'moving',
  running: 'moving',
  idle: 'idle',
  unknown: 'idle',
  completed: 'completed',
}

export const ROWS_WITHOUT_SQUAD = 4
export const SQUAD_SHOWN = 8

interface OpenChain {
  readonly key: string
  readonly title: string | null
  call: ProjectedToolCall
  tries: number
}

const notOpened = (call: ProjectedToolCall) =>
  (call.status === 'failed' || call.status === 'cancelled') && threadMentionOf(call)?.ordinal == null

const stillTyping = (call: ProjectedToolCall) => call.status === 'input-streaming'

const cameAfter = (earlier: ProjectedToolCall, later: ProjectedToolCall) =>
  stillTyping(later) || (earlier.endTime ?? earlier.timestamp) <= later.timestamp

const sameTitle = (known: string | null, title: string | null, call: ProjectedToolCall) =>
  stillTyping(call) ? (known ?? '').startsWith(title ?? '') : known === title

function openChains(refs: readonly MessageRef[]): OpenChain[] {
  const chains: OpenChain[] = []
  for (const { call } of refs) {
    const title = threadMentionOf(call)?.title ?? null
    const waiting = chains.filter((chain) => notOpened(chain.call) && cameAfter(chain.call, call))
    const again = waiting.find((chain) => sameTitle(chain.title, title, call)) ?? waiting[0]
    if (again === undefined) chains.push({ key: call.id, title, call, tries: 1 })
    else {
      again.call = call
      again.tries += 1
    }
  }
  return chains
}

function rowOf(
  id: string | null,
  ordinal: number | null,
  rows: ReadonlyMap<string, SidebarThreadRow>,
): SidebarThreadRow | null {
  const byId = id === null ? undefined : rows.get(id)
  if (byId !== undefined) return byId
  if (ordinal !== null) for (const row of rows.values()) if (row.ordinal === ordinal) return row
  return null
}

const NO_REPLIES: ReadonlyMap<string, ProjectedMessage> = new Map()

const finished = (row: SidebarThreadRow, reply: ProjectedMessage | null) =>
  row.status === 'idle' && (row.ending?.outcome === 'completed' || (row.ending == null && reply !== null))

export function threadRefItems(
  refs: readonly MessageRef[],
  rows: ReadonlyMap<string, SidebarThreadRow> | undefined,
  streaming: boolean,
  replies: ReadonlyMap<string, ProjectedMessage> = NO_REPLIES,
): ThreadRefItem[] {
  const items: ThreadRefItem[] = []
  for (const { key, title, call, tries } of openChains(refs)) {
    const mention = threadMentionOf(call)
    if (mention === null) continue
    const base = { key, title: (tries > 1 && stillTyping(call) ? title : mention.title) ?? title, ordinal: mention.ordinal, model: threadModelOf(call), reopening: tries > 1 }
    if (notOpened(call)) {
      const why = call.rejected === true ? 'refused' : call.status === 'cancelled' ? 'cancelled' : 'failed'
      items.push({ ...base, status: 'unopened', row: null, reply: null, unopened: { why, reason: notOpenedReason(call) } })
      continue
    }
    const row = rows === undefined ? null : rowOf(mention.id, mention.ordinal, rows)
    const reply = replies.get(`T${mention.ordinal}`) ?? replies.get(row?.id ?? mention.id ?? '') ?? null
    if (row === null) {
      if (!streaming && rows !== undefined && reply === null) continue
      items.push({ ...base, status: reply !== null ? 'completed' : streaming ? 'opening' : 'unknown', row, reply, unopened: null })
      continue
    }
    items.push({ ...base, title: row.title ?? base.title, ordinal: row.ordinal || mention.ordinal, status: finished(row, reply) ? 'completed' : row.status, row, reply, unopened: null })
  }
  return items
}

export const isClosable = ({ status }: ThreadRefItem): boolean => status === 'failed' || status === 'unopened' || status === 'idle'

export function closedKeyOf({ key, row }: ThreadRefItem): string {
  return row === null ? key : `${row.id}@${row.ending?.runId ?? ''}`
}

export function isClosed(item: ThreadRefItem, closed: readonly string[]): boolean {
  if (!isClosable(item)) return false
  if (item.row !== null && item.row.ending == null) return closed.some((one) => one.startsWith(`${item.row?.id}@`))
  return closed.includes(closedKeyOf(item))
}

export type ThreadRefTone = 'warn' | 'danger' | null

export function threadRefTone({ status, row }: ThreadRefItem): ThreadRefTone {
  if (status === 'unopened') return 'danger'
  return status === 'failed' ? runFaultTone(row?.ending?.fault?.kind ?? 'other') : null
}

export const threadRefClass = (status: ThreadRefStatus): ThreadRefClass => CLASS_OF[status]

export interface ThreadRefCounts {
  readonly total: number
  readonly needs: number
  readonly moving: number
  readonly idle: number
  readonly completed: number
}

export function threadRefCounts(items: readonly ThreadRefItem[]): ThreadRefCounts {
  const counts = { total: items.length, needs: 0, moving: 0, idle: 0, completed: 0 }
  for (const { status } of items) counts[CLASS_OF[status]] += 1
  return counts
}

export interface ThreadRefLayout {
  readonly squad: readonly ThreadRefItem[]
  readonly unseen: number
  readonly rows: readonly ThreadRefItem[]
}

export function threadRefLayout(items: readonly ThreadRefItem[], open: boolean): ThreadRefLayout {
  if (items.length <= ROWS_WITHOUT_SQUAD) return { squad: [], unseen: 0, rows: items }
  return {
    squad: items.slice(0, SQUAD_SHOWN),
    unseen: Math.max(0, items.length - SQUAD_SHOWN),
    rows: open ? items : items.filter((item) => CLASS_OF[item.status] === 'needs'),
  }
}
