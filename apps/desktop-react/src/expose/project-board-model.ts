import type { SidebarCard, SidebarThreadRow, SidebarThreadStatus } from '../data/sessions-sidebar'


/** 状态的先后(小的在上)。 */
export const BOARD_RANK: Readonly<Record<SidebarThreadStatus, number>> = {
  'waiting-approval': 0,
  blocked: 1,
  failed: 2,
  running: 3,
  idle: 4,
  completed: 5,
}

/** 看板那一列的行序:状态先后,同档按短号。 */
export function boardRows(rows: Iterable<SidebarThreadRow>): SidebarThreadRow[] {
  return [...rows].sort((a, b) => BOARD_RANK[a.status] - BOARD_RANK[b.status] || a.ordinal - b.ordinal)
}

/** 要人处理(等你同意 / 卡住):状态字加重(样例页)。 */
export function needsAttention(status: SidebarThreadStatus): boolean {
  return status === 'waiting-approval' || status === 'blocked'
}

/** 行首记号:完成是一枚勾,别的是一颗状态点(色调按状态;状态色只上点)。 */
export type ThreadMark = { readonly kind: 'check' } | { readonly kind: 'dot'; readonly tone: 'warn' | 'bad' | 'info' | 'idle' }

export function threadMarkOf(status: SidebarThreadStatus): ThreadMark {
  switch (status) {
    case 'completed':
      return { kind: 'check' }
    case 'waiting-approval':
    case 'blocked':
      return { kind: 'dot', tone: 'warn' }
    case 'failed':
      return { kind: 'dot', tone: 'bad' }
    case 'running':
      return { kind: 'dot', tone: 'info' }
    case 'idle':
      return { kind: 'dot', tone: 'idle' }
  }
}

/** 一段话的第一句(到第一个句末标点或换行为止,标点留着);空的答 `null`。 */
export function firstSentence(text: string | null): string | null {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return null
  const line = trimmed.split('\n')[0].trim()
  const cut = /[。！？!?]|\.(?=\s|$)/.exec(line)
  return cut ? line.slice(0, cut.index + 1) : line
}

export interface ThreadLine {
  readonly status: SidebarThreadStatus
  readonly detail: string | null
}

export function threadLineOf(row: SidebarThreadRow): ThreadLine {
  const detail =
    row.status === 'blocked' || row.status === 'failed'
      ? (row.reason?.trim() || null)
      : row.status === 'completed'
        ? firstSentence(row.summary)
        : null
  return { status: row.status, detail }
}

export function boardOwnerOf(cards: ReadonlyMap<string, SidebarCard>, sessionId: string): string {
  return cards.get(sessionId)?.parentId ?? sessionId
}
