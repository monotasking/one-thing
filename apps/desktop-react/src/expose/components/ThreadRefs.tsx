import { memo, useMemo, useRef, useState } from 'react'
import { ChevronDown } from '../../components/icons'
import { CARD_FLIP_MS, currentMotionTier } from '../../components/motion'
import { useGeometryReport } from '../../content/geometry-report'
import type { MessageRefsProps } from '../../content/message-ref-kinds'
import type { ProjectedToolCall } from '../../content/model/segments'
import { resolveToolPresenter } from '../../content/tools/presenter'
import { useAsyncPending } from '../../data/kernel/react'
import type { SidebarThreadDoing, SidebarThreadRow } from '../../data/sessions-sidebar'
import { useT, type MessageKey, type TFn } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { useFlipHeight } from '../../ui/flip-height'
import { firstSentence, threadLabel } from '../project-board-model'
import { focusProjectDrawer, useProjectDrawer, useProjectDrawerStore, type ProjectDrawerFocus } from '../project-drawer'
import { threadRefAction, threadRefActionKey, type ThreadRefAction } from '../thread-ref-actions'
import {
  SECTIONED_ABOVE,
  threadRefClass,
  threadRefHead,
  threadRefItems,
  threadRefLayout,
  type ThreadRefCounts,
  type ThreadRefEntry,
  type ThreadRefItem,
  type ThreadRefSection,
} from '../thread-refs-model'
import { statusWord, untitledThread, useSidebar, useSidebarStarted } from './ProjectView'
import { ThreadRefMark } from './ThreadRefMark'
import s from './ThreadRefs.module.css'

type OpenThread = (threadId: string, focus: ProjectDrawerFocus) => void

const NONE_EXPANDED: ReadonlySet<ThreadRefSection> = new Set()

const SECTION_LABEL: Readonly<Record<ThreadRefSection, MessageKey>> = {
  needs: 'threadRefs.moreNeeds',
  moving: 'threadRefs.sectionMoving',
  idle: 'threadRefs.sectionIdle',
  completed: 'threadRefs.sectionCompleted',
}

function doingText(doing: SidebarThreadDoing | null, t: TFn): string | null {
  if (doing === null) return null
  if (doing.kind === 'answering') return t('threadRefs.answering')
  const call = { id: '', toolId: doing.tool, toolName: doing.tool, arguments: {}, status: 'executing', timestamp: 0 } as unknown as ProjectedToolCall
  const label = resolveToolPresenter(call).row(call).workingLabel
  const word = label ? t(label.key, label.vars) : t('chat.tool.working.generic', { tool: doing.tool })
  return doing.detail === null ? word : `${word} ${doing.detail}`
}

function lineOf(row: SidebarThreadRow | null, t: TFn): string | null {
  switch (row?.status) {
    case 'running':
      return doingText(row.doing, t)
    case 'waiting-approval':
      return row.wants
    case 'blocked':
    case 'failed':
      return row.reason?.trim() || null
    case 'completed':
      return firstSentence(row.summary)
    default:
      return null
  }
}

function headWordText(counts: ThreadRefCounts, t: TFn): string {
  const { word } = threadRefHead(counts)
  switch (word.kind) {
    case 'all-done':
      return t('threadRefs.allDone')
    case 'done':
      return t('threadRefs.doneOf', { done: word.done, total: word.total })
    case 'moving':
      return t('threadRefs.moving', { n: word.n })
    case 'needs':
      return t('threadRefs.needs', { n: word.n })
    case 'idle':
      return t('threadRefs.idle', { n: word.n })
  }
}

export function ThreadRefs({ sessionId, refs, streaming }: MessageRefsProps) {
  const t = useT()
  useSidebarStarted()
  const rows = useSidebar((st) => st.threads.get(sessionId))
  const view = useProjectDrawer(sessionId)
  const report = useGeometryReport()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(NONE_EXPANDED)
  const items = useMemo(() => threadRefItems(refs, rows, streaming), [refs, rows, streaming])
  const { counts, entries } = useMemo(() => threadRefLayout(items, open, expanded), [items, open, expanded])
  useFlipHeight(rootRef, structureOf(entries, t), { durVar: '--dur-card-flip', durMs: CARD_FLIP_MS })

  if (items.length === 0) return null

  const reported = (next: boolean) =>
    report.toggle({ el: rootRef.current, open: next, durationMs: currentMotionTier() === 'none' ? 0 : CARD_FLIP_MS })
  const toggleSection = (section: ThreadRefSection) => {
    const next = reported(!expanded.has(section))
    setExpanded((before) => {
      const after = new Set(before)
      if (next) after.add(section)
      else after.delete(section)
      return after
    })
  }
  const openThread: OpenThread = (threadId, focus) => {
    useProjectDrawerStore.getState().showThread(sessionId, threadId)
    focusProjectDrawer(sessionId, focus)
  }

  return (
    <div className={s.refs} ref={rootRef} data-testid="thread-refs" data-many={counts.total > SECTIONED_ABOVE || undefined}>
      {counts.total > 1 && (
        <ButtonBase className={s.line} aria-expanded={open} data-testid="thread-refs-head" onClick={() => setOpen(reported(!open))}>
          <ThreadRefMark status={threadRefHead(counts).mark} />
          <span className={s.title}>{t('threadRefs.count', { n: counts.total })}</span>
          <span className={s.word}>{headWordText(counts, t)}</span>
          <ChevronDown className={s.chev} aria-hidden="true" />
        </ButtonBase>
      )}
      {entries.length > 0 && (
        <div className={s.rows}>
          {entries.map((entry) =>
            entry.kind === 'section' ? (
              <SectionLine key={`section:${entry.section}`} entry={entry} t={t} onToggle={toggleSection} />
            ) : (
              <ThreadLine
                key={entry.item.key}
                projectId={sessionId}
                item={entry.item}
                quiet={entry.quiet}
                current={view.open && entry.item.row !== null && view.thread === entry.item.row.id}
                t={t}
                onOpen={openThread}
              />
            ),
          )}
        </div>
      )}
    </div>
  )
}

function structureOf(entries: readonly ThreadRefEntry[], t: TFn): string {
  return entries
    .map((entry) => (entry.kind === 'section' ? `${entry.section}:${entry.expanded}` : `${entry.item.key}:${entry.item.status}:${!entry.quiet && lineOf(entry.item.row, t) !== null}`))
    .join('|')
}

function SectionLine({
  entry,
  t,
  onToggle,
}: {
  entry: Extract<ThreadRefEntry, { kind: 'section' }>
  t: TFn
  onToggle: (section: ThreadRefSection) => void
}) {
  const { section, expanded, toggle } = entry
  const label = section === 'needs' && expanded ? null : t(SECTION_LABEL[section], { n: entry.count })
  if (toggle === 'fold') {
    return (
      <ButtonBase className={s.section} aria-expanded={expanded} data-testid={`thread-refs-section-${section}`} onClick={() => onToggle(section)}>
        <span>{label}</span>
        <ChevronDown className={s.chev} aria-hidden="true" />
      </ButtonBase>
    )
  }
  return (
    <div className={s.section} data-testid={`thread-refs-section-${section}`}>
      <span>{label}</span>
      {toggle === 'more' && (
        <ButtonBase className={s.more} aria-expanded={expanded} onClick={() => onToggle(section)}>
          {t(expanded ? 'threadRefs.showLess' : 'threadRefs.showAll')}
        </ButtonBase>
      )}
    </div>
  )
}

const ThreadLine = memo(function ThreadLine({
  projectId,
  item,
  quiet,
  current,
  t,
  onOpen,
}: {
  projectId: string
  item: ThreadRefItem
  quiet: boolean
  current: boolean
  t: TFn
  onOpen: OpenThread
}) {
  const { row, status } = item
  const line = quiet ? null : lineOf(row, t)
  const title = item.title ?? (item.ordinal === null ? untitledThread(t) : threadLabel(item.ordinal))
  const word = status === 'unknown' ? null : status === 'opening' ? t('threadRefs.opening') : statusWord(status, t)
  const hasActions = row !== null && threadRefClass(status) === 'needs'
  const id = row?.id ?? item.key
  return (
    <div className={s.thread} data-testid={`thread-ref-${id}`} data-status={status} data-class={threadRefClass(status)}>
      <ButtonBase
        className={s.line}
        data-testid={`thread-ref-open-${id}`}
        aria-label={word === null ? title : `${title} ${word}`}
        aria-current={current || undefined}
        aria-disabled={row === null || undefined}
        tabIndex={row === null ? -1 : undefined}
        onClick={row === null ? undefined : () => onOpen(row.id, 'auto')}
      >
        {quiet ? <span className={s.mark} /> : <ThreadRefMark status={status} />}
        <span className={s.title}>{title}</span>
        {!quiet && word !== null && <span className={s.word}>{word}</span>}
      </ButtonBase>
      {(line !== null || hasActions) && (
        <div className={s.detail}>
          <p className={s.text}>{line}</p>
          {hasActions && <ThreadActions projectId={projectId} row={row} t={t} onOpen={onOpen} />}
        </div>
      )}
    </div>
  )
})

function ThreadActions({ projectId, row, t, onOpen }: { projectId: string; row: SidebarThreadRow; t: TFn; onOpen: OpenThread }) {
  const allowing = useAsyncPending(threadRefAction, threadRefActionKey(row.id, 'allow'))
  const denying = useAsyncPending(threadRefAction, threadRefActionKey(row.id, 'deny'))
  const act = (action: ThreadRefAction, label: MessageKey, pendingLabel: MessageKey) => (
    <AsyncButton
      size="sm"
      variant="secondary"
      className={s.act}
      action={threadRefAction}
      pendingKey={threadRefActionKey(row.id, action)}
      pendingLabel={t(pendingLabel)}
      disabled={allowing || denying}
      data-testid={`thread-ref-${action}-${row.id}`}
      onClick={() => void threadRefAction.run({ projectId, row, action })}
    >
      {t(label)}
    </AsyncButton>
  )
  return (
    <span className={s.actions}>
      {row.status === 'waiting-approval' && row.wants !== null && (
        <>
          {act('allow', 'threadRefs.allow', 'threadRefs.allowing')}
          {act('deny', 'threadRefs.deny', 'threadRefs.denying')}
        </>
      )}
      {row.status === 'blocked' && (
        <Button size="sm" variant="secondary" className={s.act} data-testid={`thread-ref-reply-${row.id}`} onClick={() => onOpen(row.id, 'reply')}>
          {t('projectView.reply')}
        </Button>
      )}
      {row.status === 'failed' && act('retry', 'threadRefs.retry', 'threadRefs.retrying')}
    </span>
  )
}
