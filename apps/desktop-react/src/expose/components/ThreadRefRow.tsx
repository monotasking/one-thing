import { memo } from 'react'
import { X } from '../../components/icons'
import type { TFn } from '../../i18n'
import { Buddy } from '../../ui/Buddy'
import { ButtonBase } from '../../ui/ButtonBase'
import { IconButton } from '../../ui/IconButton'
import { toggleThread } from '../open-thread'
import { threadLine, threadMood, threadTitle } from '../thread-ref-text'
import { isClosable, threadRefTone, type ThreadRefItem, type ThreadRefStatus, type ThreadRefTone } from '../thread-refs-model'
import s from './ThreadRefs.module.css'

export function ThreadFace({ status, tone = null, still }: { status: ThreadRefStatus; tone?: ThreadRefTone; still: boolean }) {
  const mood = threadMood(status)
  return (
    <span className={s.face} data-mood={mood} data-tone={tone ?? undefined}>
      <Buddy mood={mood} still={still} />
    </span>
  )
}

export const ThreadRefRow = memo(function ThreadRefRow({
  item,
  model,
  waiting,
  lively,
  current,
  t,
  onClose,
}: {
  item: ThreadRefItem
  model: string | null
  waiting: string | null
  lively: boolean
  current: boolean
  t: TFn
  onClose: (item: ThreadRefItem) => void
}) {
  const { key, row } = item
  const status = waiting === null ? item.status : 'idle'
  const title = threadTitle(item, t)
  const act = t(current ? 'threadRefs.collapse' : 'threadRefs.open')
  const line = waiting ?? threadLine(item, t)
  const id = row?.id ?? key
  return (
    <div className={s.thread} data-testid={`thread-ref-${id}`} data-status={status}>
      <div className={s.line}>
        <ThreadFace status={status} tone={waiting === null ? threadRefTone(item) : null} still={!lively} />
        <span className={s.words}>
          <span className={s.title}>{title}</span>
          <span className={s.text}>{line}</span>
        </span>
        <span className={s.tail}>
          <span className={s.acts}>
            {row !== null && (
              <ButtonBase
                className={s.act}
                data-testid={`thread-ref-open-${id}`}
                aria-label={`${act} ${title}`}
                aria-current={current || undefined}
                aria-expanded={current}
                onClick={() => toggleThread(row.id)}
              >
                {act}
              </ButtonBase>
            )}
            {waiting === null && isClosable(item) && (
              <IconButton size="xs" icon={X} label={t('threadRefs.close')} testId={`thread-ref-close-${id}`} onClick={() => onClose(item)} />
            )}
          </span>
          {model !== null && <span className={s.model}>{model}</span>}
        </span>
      </div>
    </div>
  )
})
