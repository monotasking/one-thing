import type { MessageRef } from '../content/message-refs'
import { threadMentionOf } from '../content/tools/presenters/threads'
import type { SidebarThreadRow, SidebarThreadStatus } from '../data/sessions-sidebar'

export type ThreadRefStatus = SidebarThreadStatus | 'opening' | 'unknown'

export interface ThreadRefItem {
  readonly key: string
  readonly status: ThreadRefStatus
  readonly title: string | null
  readonly ordinal: number | null
  readonly row: SidebarThreadRow | null
}

export type ThreadRefClass = 'needs' | 'moving' | 'idle' | 'completed'

const CLASS_OF: Readonly<Record<ThreadRefStatus, ThreadRefClass>> = {
  'waiting-approval': 'needs',
  blocked: 'needs',
  failed: 'needs',
  opening: 'moving',
  running: 'moving',
  idle: 'idle',
  unknown: 'idle',
  completed: 'completed',
}

export const ROWS_WITHOUT_SQUAD = 4
export const SQUAD_SHOWN = 8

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

const openedAt = ({ ordinal }: ThreadRefItem) => ordinal ?? Number.MAX_SAFE_INTEGER

export function threadRefItems(
  refs: readonly MessageRef[],
  rows: ReadonlyMap<string, SidebarThreadRow> | undefined,
  streaming: boolean,
): ThreadRefItem[] {
  const items: ThreadRefItem[] = []
  for (const { call } of refs) {
    const mention = threadMentionOf(call)
    if (mention === null) continue
    const row = rows === undefined ? null : rowOf(mention.id, mention.ordinal, rows)
    if (row === null && !streaming && rows !== undefined) continue
    const status = row !== null ? row.status : streaming && mention.kind === 'open' ? 'opening' : 'unknown'
    items.push({ key: call.id, status, title: row?.title ?? mention.title, ordinal: row?.ordinal || mention.ordinal, row })
  }
  return items.sort((a, b) => openedAt(a) - openedAt(b))
}

export const threadRefClass = (status: ThreadRefStatus): ThreadRefClass => CLASS_OF[status]

const asksForYou = (item: ThreadRefItem) => item.row !== null && CLASS_OF[item.status] === 'needs'

export function requestShown(items: readonly ThreadRefItem[], held: string | null): string | null {
  const from = items.findIndex((item) => item.key === held)
  if (from < 0) return items.find(asksForYou)?.key ?? null
  return [...items.slice(from), ...items.slice(0, from)].find(asksForYou)?.key ?? null
}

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
