import { useCallback, useMemo, useRef, useState } from 'react'
import { ChevronDown } from '../../components/icons'
import { CARD_FLIP_MS, currentMotionTier } from '../../components/motion'
import { useGeometryReport } from '../../content/geometry-report'
import type { MessageRefsProps } from '../../content/message-ref-kinds'
import { useT, type TFn } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { useFlipHeight } from '../../ui/flip-height'
import { Tooltip } from '../../ui/Tooltip'
import { focusProjectDrawer, useProjectDrawer, useProjectDrawerStore } from '../project-drawer'
import { squadText, threadLine, threadTitle, threadWord } from '../thread-ref-text'
import {
  requestShown,
  threadRefClass,
  threadRefCounts,
  threadRefItems,
  threadRefLayout,
  type ThreadRefItem,
} from '../thread-refs-model'
import { useSidebar, useSidebarStarted } from './ProjectView'
import { ThreadFace, ThreadRefRow, type OpenThread } from './ThreadRefRow'
import s from './ThreadRefs.module.css'

export function ThreadRefs({ sessionId, refs, streaming }: MessageRefsProps) {
  const t = useT()
  useSidebarStarted()
  const rows = useSidebar((st) => st.threads.get(sessionId))
  const view = useProjectDrawer(sessionId)
  const report = useGeometryReport()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [held, setHeld] = useState<string | null>(null)
  const items = useMemo(() => threadRefItems(refs, rows, streaming), [refs, rows, streaming])
  const layout = useMemo(() => threadRefLayout(items, open), [items, open])
  const asking = requestShown(items, held)
  if (asking !== null && asking !== held) setHeld(asking)
  useFlipHeight(rootRef, structureOf(layout.rows, asking), { durVar: '--dur-card-flip', durMs: CARD_FLIP_MS })

  const reported = useCallback(
    (next: boolean) => report.toggle({ el: rootRef.current, open: next, durationMs: currentMotionTier() === 'none' ? 0 : CARD_FLIP_MS }),
    [report],
  )
  const openThread: OpenThread = useCallback(
    (threadId, focus) => {
      useProjectDrawerStore.getState().showThread(sessionId, threadId)
      focusProjectDrawer(sessionId, focus)
    },
    [sessionId],
  )
  const ask = useCallback(
    (key: string) => {
      reported(true)
      setHeld(key)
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
              <SquadMember key={item.key} item={item} asking={item.key === asking} t={t} onOpen={openThread} onAsk={ask} />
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
              projectId={sessionId}
              item={item}
              asking={item.key === asking}
              lively={!crowded}
              current={view.open && item.row !== null && view.thread === item.row.id}
              t={t}
              onOpen={openThread}
              onAsk={ask}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function structureOf(rows: readonly ThreadRefItem[], asking: string | null): string {
  return rows
    .map(({ key, status, row }) => (key === asking ? `${key}:${status}:${row?.wants}:${row?.reason}` : key))
    .join('|')
}

function SquadMember({
  item,
  asking,
  t,
  onOpen,
  onAsk,
}: {
  item: ThreadRefItem
  asking: boolean
  t: TFn
  onOpen: OpenThread
  onAsk: (key: string) => void
}) {
  const { row, status } = item
  const needs = threadRefClass(status) === 'needs'
  const title = threadTitle(item, t)
  const word = threadWord(status, t)
  const { text, original } = threadLine(item, t)
  const line = text ?? original
  const press = () => {
    if (row === null) return
    if (needs && !asking) onAsk(item.key)
    else onOpen(row.id, 'auto')
  }
  return (
    <Tooltip content={line === null ? title : `${title} · ${line}`}>
      <ButtonBase
        className={s.member}
        data-testid={`thread-squad-${row?.id ?? item.key}`}
        aria-label={word === null ? title : `${title} ${word}`}
        aria-disabled={row === null || undefined}
        onClick={press}
      >
        <ThreadFace status={status} still={needs && !asking} />
      </ButtonBase>
    </Tooltip>
  )
}
