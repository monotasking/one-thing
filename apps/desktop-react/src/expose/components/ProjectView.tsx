import { memo, useEffect, useMemo, useState } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { ArrowLeft, Check } from '../../components/icons'
import { sessionSidebar, type SessionSidebarState, type SidebarThreadRow } from '../../data/sessions-sidebar'
import { useT, type MessageKey, type TFn } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { GroupHead } from '../../ui/GroupHead'
import { StatusDot } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import {
  boardRows,
  needsAttention,
  threadLabel,
  threadLineOf,
  threadMarkOf,
  type DurationLabel,
  type ThreadLine,
} from '../project-board-model'
import { useExposeStore } from '../store'
import s from './ProjectView.module.css'

/**
 * **项目视图**(S4-b 笔 5b;正本 `docs/design/rewrite-2026-10/project.md` §1–§3,交接 U54 ⑥、U58、U59 ①,样例页
 * `docs/session-list-proposal-2026-10.html` 的项目视图与线程视图)。两件,都挂在会话叶旁边(`project-asides.tsx` 登记,
 * 会话叶读表):
 *  · **看板**(`ProjectBoard`):项目会话的聊天右边一列,一直在(U59 ①)。一行一个线程,排序与每行写什么在
 *    `project-board-model.ts`;点一行进那个线程。随 `threads.status` 信号就地更新(数据层改那一行,随后重拉那个项目的看板
 *    补准时刻与摘要)。
 *  · **线程顶栏**(`ThreadBand`):线程会话的聊天顶上一条「← 项目名 | T3 标题」,右边是此刻的状态;点「← 项目名」回到项目。
 *    线程照旧不进侧栏。
 * 两件都只在新会话列表在场时有(新后端;旧后端没有项目这回事),数据就是新会话列表那一份(`data/sessions-sidebar.ts`):
 * 卡片给标题与父子关系,看板那张表给每个线程的状态。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 *  ① 生命周期:随会话叶挂载(中央区 / 分屏 / 架子 / 浮窗同一件,外框由 `session-asides.tsx` 摆);换会话 = 会话叶那一格重挂,
 *     它跟着;卸载随会话叶。数据层若还没起(会话总览从没打开过)就在这里叫它起(幂等)。
 *  ② UI 生命状态:看板 —— 看板还没拉到(一行「正在读看板…」)/ 没有线程(一句提示)/ 有线程;线程顶栏 —— 项目卡片
 *     还没拉到时那一截只写「项目」,看板还没拉到时右边不写状态。超量:看板那一列自己滚(线程多了不撑高聊天区)。
 *  ③ UI 交互状态:看板行 rest / hover / focus(全局环)/ 要人处理(状态字加重);返回钮 rest / hover / focus。
 */

/** 新会话列表不在场时的一份空表(hook 的次序要稳:没有数据层也照样订一份)。 */
const EMPTY_STORE = createStore<SessionSidebarState>(() => ({
  phase: 'initial',
  complete: false,
  error: null,
  cards: new Map(),
  dirs: null,
  threads: new Map(),
}))

function useSidebar<T>(selector: (state: SessionSidebarState) => T): T {
  return useStore(sessionSidebar()?.store ?? EMPTY_STORE, selector)
}

/** 数据层没起就叫它起(会话总览从没打开过时,看板与顶栏照样要有数据)。 */
function useSidebarStarted(): void {
  useEffect(() => sessionSidebar()?.start(), [])
}

/** 这条会话是项目吗(看板那一行登记的 `useShown`)。 */
export function useIsProject(sessionId: string): boolean {
  useSidebarStarted()
  return useSidebar((st) => st.cards.get(sessionId)?.kind === 'project')
}

/** 这条会话是项目里的线程吗(线程顶栏那一行登记的 `useShown`)。 */
export function useIsThread(sessionId: string): boolean {
  useSidebarStarted()
  return useSidebar((st) => (st.cards.get(sessionId)?.parentId ?? null) !== null)
}

const STATUS_WORD: Readonly<Record<SidebarThreadRow['status'], MessageKey>> = {
  'waiting-approval': 'projectView.state.waiting',
  blocked: 'projectView.state.blocked',
  failed: 'projectView.state.failed',
  running: 'projectView.state.running',
  idle: 'projectView.state.idle',
  completed: 'projectView.state.completed',
}

function durationText(label: DurationLabel, t: TFn): string {
  switch (label.kind) {
    case 'under5':
      return t('projectView.duration.under5')
    case 'minutes':
      return t('projectView.duration.minutes', { n: label.n })
    case 'hours':
      return t('projectView.duration.hours', { n: label.n })
    case 'days':
      return t('projectView.duration.days', { n: label.n })
  }
}

/** 状态字(卡住带时长):「卡住 15 分钟」「进行中」「完成」。 */
function statusText(line: ThreadLine, t: TFn): string {
  const word = t(STATUS_WORD[line.status])
  return line.duration ? `${word} ${durationText(line.duration, t)}` : word
}

/** 行首记号:完成一枚勾,别的一颗状态点(状态色只上记号)。名字只念状态字。 */
function ThreadMarkView({ status, t }: { status: SidebarThreadRow['status']; t: TFn }) {
  const mark = threadMarkOf(status)
  const label = t(STATUS_WORD[status])
  if (mark.kind === 'check') {
    return (
      <span className={s.mark} data-mark="check" role="img" aria-label={label}>
        <Check className={s.check} strokeWidth={2} aria-hidden="true" />
      </span>
    )
  }
  return (
    <span className={s.mark} data-mark={mark.tone}>
      <StatusDot tone={mark.tone} label={label} />
    </span>
  )
}

/**
 * 卡住那一行的时长按桶写,同一桶内字不变;有卡住的行时每分钟重算一次「此刻」(跨桶时那一行跟着换字),没有就不起计时器。
 */
function useMinuteClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

const enterSession = (sessionId: string) => useExposeStore.getState().enterSession(sessionId)

const untitled = (t: TFn) => t('sessionSidebar.untitledCoding')

/** 看板上的一行(两行字;整行是一颗结构性按钮,点了进那个线程)。 */
const BoardRow = memo(function BoardRow({ row, now, t }: { row: SidebarThreadRow; now: number; t: TFn }) {
  const line = threadLineOf(row, now)
  return (
    <ButtonBase
      className={s.row}
      data-testid={`project-board-row-${row.id}`}
      data-status={row.status}
      data-attn={needsAttention(row.status) ? '' : undefined}
      onClick={() => enterSession(row.id)}
    >
      <ThreadMarkView status={row.status} t={t} />
      <span className={s.rowMain}>
        <span className={s.rowTitleLine}>
          <span className={s.ordinal}>{threadLabel(row.ordinal)}</span>
          <span className={s.rowTitle}>{row.title ?? untitled(t)}</span>
        </span>
        <span className={s.rowStatusLine}>
          <span className={s.rowStatus} data-testid={`project-board-status-${row.id}`}>
            {statusText(line, t)}
          </span>
          {line.detail && (
            <>
              {' · '}
              <span data-testid={`project-board-detail-${row.id}`}>{line.detail}</span>
            </>
          )}
        </span>
      </span>
    </ButtonBase>
  )
})

/** 项目会话聊天右边那一列看板。 */
export function ProjectBoard({ sessionId }: { sessionId: string }) {
  const t = useT()
  const rows = useSidebar((st) => st.threads.get(sessionId))
  const sorted = useMemo(() => (rows ? boardRows(rows.values()) : null), [rows])
  const now = useMinuteClock(Boolean(sorted?.some((row) => row.status === 'blocked')))
  return (
    <aside className={s.board} aria-label={t('projectView.boardLabel')} data-testid="project-board">
      <GroupHead label={<span className={s.boardHeadLabel}>{t('projectView.board')}</span>} className={s.boardHead} />
      <div className={s.boardList}>
        {sorted === null ? (
          <p className={s.boardNote}>{t('projectView.loading')}</p>
        ) : sorted.length === 0 ? (
          <p className={s.boardNote}>{t('projectView.empty')}</p>
        ) : (
          sorted.map((row) => <BoardRow key={row.id} row={row} now={now} t={t} />)
        )}
      </div>
    </aside>
  )
}

/** 线程会话聊天顶上那一条:「← 项目名 | T3 标题」,右边此刻的状态。 */
export function ThreadBand({ sessionId }: { sessionId: string }) {
  const t = useT()
  const card = useSidebar((st) => st.cards.get(sessionId))
  const parentId = card?.parentId ?? null
  const parent = useSidebar((st) => (parentId ? st.cards.get(parentId) : undefined))
  const row = useSidebar((st) => (parentId ? st.threads.get(parentId)?.get(sessionId) : undefined))
  const now = useMinuteClock(row?.status === 'blocked')
  if (!card || parentId === null) return null
  const projectName = parent?.title ?? t('projectView.projectFallback')
  const ordinal = row?.ordinal ?? card.ordinal
  const title = card.title ?? untitled(t)
  // 顶带上短号与标题是同一串字(样例页的线程名那一格),不像看板那样把短号压淡一档。
  const name = ordinal !== null ? `${threadLabel(ordinal)} ${title}` : title
  return (
    <div className={s.band} data-testid="thread-band">
      <Tooltip content={t('projectView.back', { name: projectName })}>
        <ButtonBase
          className={s.back}
          data-testid="thread-band-back"
          aria-label={t('projectView.back', { name: projectName })}
          onClick={() => enterSession(parentId)}
        >
          <ArrowLeft className={s.backIcon} strokeWidth={1.75} aria-hidden="true" />
          <span className={s.backName}>{projectName}</span>
        </ButtonBase>
      </Tooltip>
      <span className={s.sep} aria-hidden="true" />
      <Tooltip content={name}>
        <span className={s.threadName} data-testid="thread-band-title" tabIndex={-1}>
          {name}
        </span>
      </Tooltip>
      {row && (
        <span className={s.bandStatus} data-testid="thread-band-status" data-status={row.status}>
          <ThreadMarkView status={row.status} t={t} />
          <span>{statusText(threadLineOf(row, now), t)}</span>
        </span>
      )}
    </div>
  )
}
