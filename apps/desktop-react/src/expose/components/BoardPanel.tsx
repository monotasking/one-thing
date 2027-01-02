import { memo, useMemo } from 'react'
import { Check, MessagesSquare, RotateCcw } from '../../components/icons'
import { useAsyncPending } from '../../data/kernel/react'
import type { SidebarThreadRow } from '../../data/sessions-sidebar'
import { useT, type TFn } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'
import { HelpTip } from '../../ui/HelpTip'
import { IconButton } from '../../ui/IconButton'
import { PendingTitle } from '../../ui/PendingTitle'
import { openThread } from '../open-thread'
import { boardOwnerOf, boardRows, needsAttention, threadLineOf } from '../project-board-model'
import { useExposeStore } from '../store'
import { useShownSession } from '../use-shown-session'
import { setThreadStatus } from '../thread-status-action'
import { statusWord, ThreadMark, useSidebar, useSidebarStarted } from './ProjectView'
import { isTitlePending, sessionTitleOf, threadTitleOf } from './session-title'
import s from './BoardPanel.module.css'

export function BoardPanel() {
  const t = useT()
  useSidebarStarted()
  const currentId = useExposeStore((st) => st.currentSessionId)
  const ownerId = useSidebar((st) => boardOwnerOf(st.cards, currentId))
  const owner = useSidebar((st) => st.cards.get(ownerId))
  const rows = useSidebar((st) => st.threads.get(ownerId))
  const loading = useSidebar((st) => rows === undefined && (st.phase === 'initial' || owner?.kind === 'project'))
  const isShown = useShownSession()
  const sorted = useMemo(() => boardRows(rows?.values() ?? []), [rows])
  const threadShown = sorted.some((row) => isShown(row.id))
  return (
    <div className={s.panel} data-testid="project-board" data-owner={ownerId}>
      {loading ? (
        <p className={s.note}>{t('projectView.loading')}</p>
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
        <>
          <ButtonBase
            className={`${s.row} ${s.owner}`}
            data-testid="project-board-owner"
            aria-current={(!threadShown && isShown(ownerId)) || undefined}
            onClick={() => openThread(ownerId)}
          >
            <span className={s.mark}>
              <MessagesSquare className={s.ownerIcon} strokeWidth={1.75} aria-hidden="true" />
            </span>
            <span className={s.title}>
              <PendingTitle pending={owner !== undefined && isTitlePending(owner)} pendingLabel={t('session.naming')}>
                {owner === undefined ? t('topbar.newSession') : sessionTitleOf(owner, t)}
              </PendingTitle>
            </span>
          </ButtonBase>
          {sorted.map((row) => (
            <BoardRow key={row.id} row={row} current={isShown(row.id)} t={t} />
          ))}
        </>
      )}
    </div>
  )
}

const BoardRow = memo(function BoardRow({ row, current, t }: { row: SidebarThreadRow; current: boolean; t: TFn }) {
  const line = threadLineOf(row)
  return (
    <div className={s.item}>
      <ButtonBase
        className={s.row}
        data-testid={`project-board-row-${row.id}`}
        data-status={row.status}
        data-attn={needsAttention(row.status) ? '' : undefined}
        aria-current={current || undefined}
        onClick={() => openThread(row.id)}
      >
        <ThreadMark status={row.status} t={t} />
        <span className={s.words}>
          <span className={s.title}>{threadTitleOf(row.title, row.ordinal, t)}</span>
          <span className={s.statusLine}>
            <span className={s.status} data-testid={`project-board-status-${row.id}`}>
              {statusWord(line.status, t)}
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
      <StatusAction row={row} t={t} />
    </div>
  )
})

function StatusAction({ row, t }: { row: SidebarThreadRow; t: TFn }) {
  const pending = useAsyncPending(setThreadStatus, row.id)
  if (row.status !== 'blocked' && row.status !== 'completed') return null
  const reopen = row.status === 'completed'
  return (
    <IconButton
      className={s.action}
      icon={reopen ? RotateCcw : Check}
      size="sm"
      label={t(reopen ? 'projectView.reopen' : 'projectView.markDone')}
      disabled={pending}
      aria-busy={pending || undefined}
      testId={`project-board-${reopen ? 'reopen' : 'done'}-${row.id}`}
      onClick={() => void setThreadStatus.run({ threadId: row.id, state: reopen ? 'reopened' : 'completed' })}
    />
  )
}
