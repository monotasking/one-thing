import { useCallback, useMemo, useRef, useState } from 'react'
import { ChevronDown } from '../../components/icons'
import { CARD_FLIP_MS, currentMotionTier } from '../../components/motion'
import { useGeometryReport } from '../../content/geometry-report'
import type { MessageRefsProps } from '../../content/message-ref-kinds'
import { useRunBookings, type RunBooking } from '../../data/run-resume'
import { useT, type TFn } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { useFlipHeight } from '../../ui/flip-height'
import { Tooltip } from '../../ui/Tooltip'
import { useClosedNotices } from '../closed-notices'
import { toggleThread } from '../open-thread'
import { clockText } from '../run-fault-text'
import { useThreadReplies } from '../thread-replies'
import { useShownSession } from '../use-shown-session'
import { squadText, threadLine, threadTitle, threadWord } from '../thread-ref-text'
import { closedKeyOf, isClosed, threadRefCounts, threadRefItems, threadRefLayout, threadRefTone, type ThreadRefItem } from '../thread-refs-model'
import { useSidebar, useSidebarStarted } from './ProjectView'
import { ThreadFace, ThreadRefRow } from './ThreadRefRow'
import s from './ThreadRefs.module.css'

const shortModel = (model: string | null | undefined) => model?.split('/').at(-1) || null

export function ThreadRefs({ sessionId, refs, streaming }: MessageRefsProps) {
  const t = useT()
  useSidebarStarted()
  const rows = useSidebar((st) => st.threads.get(sessionId))
  const cards = useSidebar((st) => st.cards)
  const replies = useThreadReplies(sessionId)
  const closed = useClosedNotices((st) => st.cards)
  const bookings = useRunBookings()
  const now = Date.now()
  const isShown = useShownSession()
  const report = useGeometryReport()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const items = useMemo(
    () => threadRefItems(refs, rows, streaming, replies).filter((item) => bookedAt(bookings, item) !== null || !isClosed(item, closed)),
    [refs, rows, streaming, replies, closed, bookings],
  )
  const layout = useMemo(() => threadRefLayout(items, open), [items, open])
  useFlipHeight(rootRef, layout.rows.map(({ key }) => key).join('|'), { durVar: '--dur-card-flip', durMs: CARD_FLIP_MS })

  const reported = useCallback(
    (next: boolean) => report.toggle({ el: rootRef.current, open: next, durationMs: currentMotionTier() === 'none' ? 0 : CARD_FLIP_MS }),
    [report],
  )
  const close = useCallback(
    (item: ThreadRefItem) => {
      reported(false)
      const { closeCard, closeFaults } = useClosedNotices.getState()
      closeCard(closedKeyOf(item))
      if (item.row?.ending?.runId != null) closeFaults([item.row.ending.runId])
    },
    [reported],
  )

  if (items.length === 0) return null
  const crowded = layout.squad.length > 0

  return (
    <div className={s.refs} ref={rootRef} data-testid="thread-refs" data-crowded={crowded || undefined}>
      {crowded && (
        <>
          <div className={s.squad}>
            {layout.squad.map((item) => (
              <SquadMember key={item.key} item={item} t={t} />
            ))}
            {layout.unseen > 0 && <span className={s.unseen}>{t('threadRefs.unseen', { n: layout.unseen })}</span>}
          </div>
          <ButtonBase className={s.head} aria-expanded={open} data-testid="thread-refs-head" onClick={() => setOpen(reported(!open))}>
            <span className={s.sum}>{squadText(threadRefCounts(items), t)}</span>
            <span className={s.more}>{t(open ? 'threadRefs.showLess' : 'threadRefs.showAll')}</span>
            <ChevronDown className={s.chev} aria-hidden="true" />
          </ButtonBase>
        </>
      )}
      {layout.rows.length > 0 && (
        <div className={s.rows}>
          {layout.rows.map((item) => (
            <ThreadRefRow
              key={item.key}
              item={item}
              model={shortModel((item.row === null ? null : cards.get(item.row.id)?.modelId) ?? item.model)}
              waiting={waitingText(bookings, item, now, t)}
              lively={!crowded}
              current={item.row !== null && isShown(item.row.id)}
              t={t}
              onClose={close}
            />
          ))}
        </div>
      )}
    </div>
  )
}

const bookedAt = (bookings: readonly RunBooking[], { row }: ThreadRefItem): number | null =>
  bookings.find((booking) => booking.sessionId === row?.id)?.at ?? null

function waitingText(bookings: readonly RunBooking[], item: ThreadRefItem, now: number, t: TFn): string | null {
  const at = bookedAt(bookings, item)
  return at === null ? null : t('runNotice.booked', { time: clockText(at, now) })
}

function SquadMember({ item, t }: { item: ThreadRefItem; t: TFn }) {
  const { row, status } = item
  const title = threadTitle(item, t)
  const word = threadWord(status, t)
  const line = threadLine(item, t)
  return (
    <Tooltip content={line === null ? title : `${title} · ${line}`}>
      <ButtonBase
        className={s.member}
        data-testid={`thread-squad-${row?.id ?? item.key}`}
        aria-label={word === null ? title : `${title} ${word}`}
        aria-disabled={row === null || undefined}
        onClick={() => {
          if (row !== null) toggleThread(row.id)
        }}
      >
        <ThreadFace status={status} tone={threadRefTone(item)} still={false} />
      </ButtonBase>
    </Tooltip>
  )
}
