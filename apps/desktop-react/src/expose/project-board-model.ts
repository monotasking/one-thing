import type { SidebarThreadRow, SidebarThreadStatus } from '../data/sessions-sidebar'

/**
 * **项目视图的看板:排序与每行写什么**(S4-b 笔 5b;正本 `docs/design/rewrite-2026-10/project.md` §1–§3,交接 U59 ①,
 * 样例页 `docs/session-list-proposal-2026-10.html` 的项目视图与线程视图)。纯函数。
 *
 * 一行一个线程,两行字:上一行短号 T<n> + 标题,下一行状态字(卡住带时长)+ 「 · 」+ 卡住的原因 / 失败的报错 / 完成摘要的
 * 第一句。排序:要人处理的在最上(等你同意 → 卡住 → 失败),再是进行中、空闲,完成的沉底;同一档按短号。
 *
 * 时长只给卡住(与完成)的那条声明的落账时刻算 —— 后端只给这两种起始时刻(`project.md` §2:等同意 / 进行中是核心
 * 事实,没有起始时刻);完成照样例页只写「完成」,不带时长。时长按桶写(与后端环境块同一套桶:不到 5 分钟、5 的倍数
 * 分钟、整小时、整天),同一桶内字一样,屏上不会每分钟跳一次。
 */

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

/** 时长的桶(界面查字典拼字;纯函数只产标识)。 */
export type DurationLabel =
  | { readonly kind: 'under5' }
  | { readonly kind: 'minutes'; readonly n: number }
  | { readonly kind: 'hours'; readonly n: number }
  | { readonly kind: 'days'; readonly n: number }

export function durationBucket(ms: number): DurationLabel {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  if (minutes < 5) return { kind: 'under5' }
  if (minutes < 60) return { kind: 'minutes', n: Math.floor(minutes / 5) * 5 }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { kind: 'hours', n: hours }
  return { kind: 'days', n: Math.floor(hours / 24) }
}

/** 一段话的第一句(到第一个句末标点或换行为止,标点留着);空的答 `null`。 */
export function firstSentence(text: string | null): string | null {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return null
  const line = trimmed.split('\n')[0].trim()
  const cut = /[。！？!?]|\.(?=\s|$)/.exec(line)
  return cut ? line.slice(0, cut.index + 1) : line
}

/** 一行下面那行字的几件(状态 / 时长 / 细节),界面拼。 */
export interface ThreadLine {
  readonly status: SidebarThreadStatus
  readonly duration: DurationLabel | null
  readonly detail: string | null
}

export function threadLineOf(row: SidebarThreadRow, now: number): ThreadLine {
  const duration = row.status === 'blocked' && row.since !== null ? durationBucket(now - row.since) : null
  const detail =
    row.status === 'blocked' || row.status === 'failed'
      ? (row.reason?.trim() || null)
      : row.status === 'completed'
        ? firstSentence(row.summary)
        : null
  return { status: row.status, duration, detail }
}

/** 短号的写法。 */
export const threadLabel = (ordinal: number) => `T${ordinal}`
