import { memo, useEffect, useMemo, useState } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { Check } from '../../components/icons'
import { sessionSidebar, type SessionSidebarState, type SidebarThreadRow } from '../../data/sessions-sidebar'
import { useT, type MessageKey, type TFn } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { HelpTip } from '../../ui/HelpTip'
import { StatusDot } from '../../ui/StatusDot'
import {
  boardRows,
  needsAttention,
  threadLabel,
  threadLineOf,
  threadMarkOf,
  type DurationLabel,
  type ThreadLine,
} from '../project-board-model'
import s from './ProjectView.module.css'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'

/**
 * **项目视图的零件**(S4-b 笔 5b 立,10-25 方案一改成抽屉;正本 `docs/design/rewrite-2026-10/project.md` §1–§3,
 * 比稿 `apps/desktop-react/docs/ui-proposals-2026-10-25.md` 方案一)。三处读它:右边那条抽屉的看板页与线程页
 * (`ProjectDrawer.tsx`)、主聊天里那张「开了线程」工具卡(`ThreadToolCard.tsx`)、顶带右端那枚开关。交出几类东西:
 *  · 数据:新会话列表那一份(`data/sessions-sidebar.ts`)的订阅 `useSidebar`、叫它起的 `useSidebarStarted`、这条会话
 *    是不是项目 `useIsProject`;
 *  · 字:状态字 `statusText`(「卡住 15 分钟」「进行中」「完成」)、状态名 `statusWord`、时长 `durationText`;
 *  · 零件:行首记号 `ThreadMark`(完成一枚勾、别的一颗状态点)、一分钟一跳的钟 `useMinuteClock`、看板那一页的身子
 *    `BoardList`(一行一个线程,排序与每行写什么在 `project-board-model.ts`)。
 * 旧后端没有项目这回事:新会话列表不在场时这里读到的是一份空表,登记那一头(`project-asides.tsx`)整格不挂。
 *
 * ── 看板那一页的三张状态表(抽屉自己的三张表在 `ProjectDrawer.tsx` 文件头)───────────────
 *  ① 生命周期:随抽屉的身子挂载(抽屉开着、或刚收起还在收的那 180ms);数据层若还没起(会话总览从没打开过)就在这里
 *     叫它起(幂等)。行的 key 是线程 id,状态一变就地换那一行的字(同一个 DOM 节点),排序变了只挪位置。
 *  ② UI 生命状态:看板还没拉到(一行「正在读看板…」)/ 没有线程(一句提示)/ 有线程。超量:那一页自己滚,线程多了不撑高抽屉。
 *  ③ UI 交互状态:行 rest / hover / focus(全局环)/ 要人处理(状态字加重);点一行 = 翻到那个线程(不进线程那一格叶)。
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

export function useSidebar<T>(selector: (state: SessionSidebarState) => T): T {
  return useStore(sessionSidebar()?.store ?? EMPTY_STORE, selector)
}

/** 数据层没起就叫它起(会话总览从没打开过时,看板与工具卡照样要有数据)。 */
export function useSidebarStarted(): void {
  useEffect(() => sessionSidebar()?.start(), [])
}

/** 这条会话是项目吗(抽屉与它的开关登记的 `useShown`)。 */
export function useIsProject(sessionId: string): boolean {
  useSidebarStarted()
  return useSidebar((st) => st.cards.get(sessionId)?.kind === 'project')
}

const STATUS_WORD: Readonly<Record<SidebarThreadRow['status'], MessageKey>> = {
  'waiting-approval': 'projectView.state.waiting',
  blocked: 'projectView.state.blocked',
  failed: 'projectView.state.failed',
  running: 'projectView.state.running',
  idle: 'projectView.state.idle',
  completed: 'projectView.state.completed',
}

/** 状态名(「卡住」「进行中」)。 */
export function statusWord(status: SidebarThreadRow['status'], t: TFn): string {
  return t(STATUS_WORD[status])
}

/** 时长那一格(「不到 5 分钟」「15 分钟」)。 */
export function durationText(label: DurationLabel, t: TFn): string {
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
export function statusText(line: ThreadLine, t: TFn): string {
  const word = statusWord(line.status, t)
  return line.duration ? `${word} ${durationText(line.duration, t)}` : word
}

/**
 * 行首记号:完成一枚勾,别的一颗状态点(状态色只上记号)。名字只念状态字。`className` 给消费方挂自己的那一格
 * (工具卡要它带上工具图标的位与呼吸节奏)。
 */
export function ThreadMark({ status, t, className }: { status: SidebarThreadRow['status']; t: TFn; className?: string }) {
  const mark = threadMarkOf(status)
  const label = statusWord(status, t)
  const cls = className ? `${s.mark} ${className}` : s.mark
  if (mark.kind === 'check') {
    return (
      <span className={cls} data-mark="check" role="img" aria-label={label}>
        <Check className={s.check} strokeWidth={2} aria-hidden="true" />
      </span>
    )
  }
  return (
    <span className={cls} data-mark={mark.tone}>
      <StatusDot tone={mark.tone} label={label} />
    </span>
  )
}

/**
 * 卡住那一行的时长按桶写,同一桶内字不变;有卡住的行时每分钟重算一次「此刻」(跨桶时那一行跟着换字),没有就不起计时器。
 */
export function useMinuteClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

/** 还没起标题的线程那一格占位(不编一个名字)。 */
export const untitledThread = (t: TFn) => t('sessionSidebar.untitledCoding')

/** 看板上的一行(两行字;整行是一颗结构性按钮,点了翻到那个线程)。 */
const BoardRow = memo(function BoardRow({
  row,
  now,
  t,
  onOpen,
}: {
  row: SidebarThreadRow
  now: number
  t: TFn
  onOpen: (threadId: string) => void
}) {
  const line = threadLineOf(row, now)
  return (
    <ButtonBase
      className={s.row}
      data-testid={`project-board-row-${row.id}`}
      data-status={row.status}
      data-attn={needsAttention(row.status) ? '' : undefined}
      onClick={() => onOpen(row.id)}
    >
      <ThreadMark status={row.status} t={t} />
      <span className={s.rowMain}>
        <span className={s.rowTitleLine}>
          <span className={s.ordinal}>{threadLabel(row.ordinal)}</span>
          <span className={s.rowTitle}>{row.title ?? untitledThread(t)}</span>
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

/** 看板那一页的身子:一行一个线程(要处理的在上,完成的沉底)。 */
export function BoardList({ projectId, onOpen }: { projectId: string; onOpen: (threadId: string) => void }) {
  const t = useT()
  useSidebarStarted()
  const rows = useSidebar((st) => st.threads.get(projectId))
  const sorted = useMemo(() => (rows ? boardRows(rows.values()) : null), [rows])
  const now = useMinuteClock(Boolean(sorted?.some((row) => row.status === 'blocked')))
  return (
    <div className={s.boardList} data-testid="project-board">
      {sorted === null ? (
        <p className={s.boardNote}>{t('projectView.loading')}</p>
      ) : sorted.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {t('projectView.empty')}
              <HelpTip content={t('projectView.emptyHelp')} className={s.emptyHelp} />
            </EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        sorted.map((row) => <BoardRow key={row.id} row={row} now={now} t={t} onOpen={onOpen} />)
      )}
    </div>
  )
}
