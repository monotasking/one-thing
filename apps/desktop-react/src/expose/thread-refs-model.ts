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
export type ThreadRefSection = ThreadRefClass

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

const RANK: Readonly<Record<ThreadRefStatus, number>> = {
  'waiting-approval': 0,
  blocked: 1,
  failed: 2,
  opening: 3,
  running: 4,
  idle: 5,
  unknown: 6,
  completed: 7,
}

export const SECTIONED_ABOVE = 5
const NEEDS_SHOWN = 3
const MOVING_SHOWN = 4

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
    items.push({ key: call.id, status, title: row?.title ?? mention.title, ordinal: row?.ordinal ?? mention.ordinal, row })
  }
  return items.sort((a, b) => RANK[a.status] - RANK[b.status] || (a.ordinal ?? Number.MAX_SAFE_INTEGER) - (b.ordinal ?? Number.MAX_SAFE_INTEGER))
}

export const threadRefClass = (status: ThreadRefStatus): ThreadRefClass => CLASS_OF[status]

export type ThreadRefEntry =
  | { readonly kind: 'thread'; readonly item: ThreadRefItem; readonly quiet: boolean }
  | {
      readonly kind: 'section'
      readonly section: ThreadRefSection
      readonly count: number
      readonly expanded: boolean
      readonly toggle: 'none' | 'more' | 'fold'
    }

export interface ThreadRefCounts {
  readonly total: number
  readonly needs: number
  readonly moving: number
  readonly idle: number
  readonly completed: number
}

export interface ThreadRefLayout {
  readonly counts: ThreadRefCounts
  readonly entries: readonly ThreadRefEntry[]
}

export function threadRefLayout(
  items: readonly ThreadRefItem[],
  open: boolean,
  expanded: ReadonlySet<ThreadRefSection>,
): ThreadRefLayout {
  const groups: Record<ThreadRefClass, ThreadRefItem[]> = { needs: [], moving: [], idle: [], completed: [] }
  for (const item of items) groups[CLASS_OF[item.status]].push(item)
  const counts: ThreadRefCounts = {
    total: items.length,
    needs: groups.needs.length,
    moving: groups.moving.length,
    idle: groups.idle.length,
    completed: groups.completed.length,
  }
  const thread = (item: ThreadRefItem, quiet: boolean): ThreadRefEntry => ({ kind: 'thread', item, quiet })
  if (items.length === 1) return { counts, entries: [thread(items[0], false)] }

  const entries: ThreadRefEntry[] = []
  const allNeeds = expanded.has('needs')
  for (const item of allNeeds ? groups.needs : groups.needs.slice(0, NEEDS_SHOWN)) entries.push(thread(item, false))
  if (groups.needs.length > NEEDS_SHOWN) {
    entries.push({ kind: 'section', section: 'needs', count: groups.needs.length - NEEDS_SHOWN, expanded: allNeeds, toggle: 'more' })
  }
  if (!open) return { counts, entries }

  if (items.length <= SECTIONED_ABOVE) {
    for (const item of [...groups.moving, ...groups.idle, ...groups.completed]) entries.push(thread(item, false))
    return { counts, entries }
  }
  if (groups.moving.length > 0) {
    const all = expanded.has('moving')
    entries.push({
      kind: 'section',
      section: 'moving',
      count: groups.moving.length,
      expanded: all,
      toggle: groups.moving.length > MOVING_SHOWN ? 'more' : 'none',
    })
    for (const item of all ? groups.moving : groups.moving.slice(0, MOVING_SHOWN)) entries.push(thread(item, true))
  }
  for (const section of ['idle', 'completed'] as const) {
    if (groups[section].length === 0) continue
    const all = expanded.has(section)
    entries.push({ kind: 'section', section, count: groups[section].length, expanded: all, toggle: 'fold' })
    if (all) for (const item of groups[section]) entries.push(thread(item, true))
  }
  return { counts, entries }
}

export type ThreadRefHeadWord =
  | { readonly kind: 'all-done' }
  | { readonly kind: 'done'; readonly done: number; readonly total: number }
  | { readonly kind: 'moving' | 'needs' | 'idle'; readonly n: number }

export function threadRefHead(counts: ThreadRefCounts): { mark: ThreadRefStatus; word: ThreadRefHeadWord } {
  const { total, completed, moving, needs, idle } = counts
  const mark = completed === total ? 'completed' : moving > 0 ? 'running' : 'idle'
  if (completed === total) return { mark, word: { kind: 'all-done' } }
  if (moving === 0 && needs === 0) return { mark, word: { kind: 'idle', n: idle } }
  if (completed > 0) return { mark, word: { kind: 'done', done: completed, total } }
  return { mark, word: moving > 0 ? { kind: 'moving', n: moving } : { kind: 'needs', n: needs } }
}
