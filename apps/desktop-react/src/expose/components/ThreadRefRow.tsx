import { memo, useLayoutEffect, useRef } from 'react'
import { REQUEST_SWAP_GUARD_MS } from '../../components/motion'
import { useAsyncPending } from '../../data/kernel/react'
import type { SidebarThreadRow } from '../../data/sessions-sidebar'
import type { MessageKey, TFn } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { Buddy } from '../../ui/Buddy'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import type { ProjectDrawerFocus } from '../project-drawer'
import { threadRefAction, threadRefActionKey, type ThreadRefAction } from '../thread-ref-actions'
import { threadLine, threadMood, threadTitle, threadWord } from '../thread-ref-text'
import { threadRefClass, type ThreadRefItem, type ThreadRefStatus } from '../thread-refs-model'
import s from './ThreadRefs.module.css'

export type OpenThread = (threadId: string, focus: ProjectDrawerFocus) => void

export function ThreadFace({ status, still }: { status: ThreadRefStatus; still: boolean }) {
  const mood = threadMood(status)
  return (
    <span className={s.face} data-mood={mood}>
      <Buddy mood={mood} still={still} />
    </span>
  )
}

export const ThreadRefRow = memo(function ThreadRefRow({
  projectId,
  item,
  asking,
  lively,
  current,
  t,
  onOpen,
  onAsk,
}: {
  projectId: string
  item: ThreadRefItem
  asking: boolean
  lively: boolean
  current: boolean
  t: TFn
  onOpen: OpenThread
  onAsk: (key: string) => void
}) {
  const { row, status } = item
  const needs = threadRefClass(status) === 'needs'
  const title = threadTitle(item, t)
  const word = threadWord(status, t)
  const { text, original } = threadLine(item, t)
  const line = asking ? text : text ?? original
  const id = row?.id ?? item.key
  const press = () => {
    if (row === null) return
    if (needs && !asking) onAsk(item.key)
    else onOpen(row.id, 'auto')
  }
  return (
    <div className={s.thread} data-testid={`thread-ref-${id}`} data-status={status} data-asking={asking || undefined}>
      <ButtonBase
        className={s.line}
        data-testid={`thread-ref-open-${id}`}
        aria-label={word === null ? title : `${title} ${word}`}
        aria-current={current || undefined}
        aria-disabled={row === null || undefined}
        tabIndex={row === null ? -1 : undefined}
        onClick={press}
      >
        <ThreadFace status={status} still={needs ? !asking : !lively} />
        <span className={s.words}>
          <span className={s.title}>{title}</span>
          {line !== null && <span className={s.text}>{line}</span>}
        </span>
        {needs && <span className={s.word}>{word}</span>}
      </ButtonBase>
      {asking && row !== null && (
        <>
          {original !== null && <p className={s.original}>{original}</p>}
          <RequestActions key={`${row.status}:${row.wants}`} projectId={projectId} row={row} t={t} onOpen={onOpen} />
        </>
      )}
    </div>
  )
})

function RequestActions({ projectId, row, t, onOpen }: { projectId: string; row: SidebarThreadRow; t: TFn; onOpen: OpenThread }) {
  const shownAt = useRef(0)
  useLayoutEffect(() => {
    shownAt.current = performance.now()
  }, [])
  const allowing = useAsyncPending(threadRefAction, threadRefActionKey(row.id, 'allow'))
  const denying = useAsyncPending(threadRefAction, threadRefActionKey(row.id, 'deny'))
  const guarded = (run: () => void) => () => {
    if (performance.now() - shownAt.current >= REQUEST_SWAP_GUARD_MS) run()
  }
  const act = (action: ThreadRefAction, label: MessageKey, pendingLabel: MessageKey) => (
    <AsyncButton
      size="md"
      variant="secondary"
      className={s.act}
      action={threadRefAction}
      pendingKey={threadRefActionKey(row.id, action)}
      pendingLabel={t(pendingLabel)}
      disabled={allowing || denying}
      data-act={action}
      data-testid={`thread-ref-${action}-${row.id}`}
      onClick={guarded(() => void threadRefAction.run({ projectId, row, action }))}
    >
      {t(label)}
    </AsyncButton>
  )
  switch (row.status) {
    case 'waiting-approval':
      return row.wants === null ? null : (
        <div className={s.actions}>
          {act('allow', 'threadRefs.allow', 'threadRefs.allowing')}
          {act('deny', 'threadRefs.deny', 'threadRefs.denying')}
        </div>
      )
    case 'failed':
      return <div className={s.actions}>{act('retry', 'threadRefs.retry', 'threadRefs.retrying')}</div>
    case 'blocked':
      return (
        <div className={s.actions}>
          <Button
            size="md"
            variant="secondary"
            className={s.act}
            data-testid={`thread-ref-reply-${row.id}`}
            onClick={guarded(() => onOpen(row.id, 'reply'))}
          >
            {t('projectView.reply')}
          </Button>
        </div>
      )
    default:
      return null
  }
}
