import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { X } from '../../components/icons'
import { composerStoreFor } from '../../composer/store'
import { openSettingsPage } from '../../content/settings/store'
import { useChatSourceOf } from '../../data/chat-source'
import { useAsyncPending } from '../../data/kernel'
import { useProviderOptions } from '../../data/models-source'
import { runFaultTone } from '../../data/run-fault'
import { useRunBookings } from '../../data/run-resume'
import { formatQuantity } from '../../format/quantity'
import { useT, type TFn } from '../../i18n'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { IconButton } from '../../ui/IconButton'
import { useClosedNotices } from '../closed-notices'
import { cancelBooking, resumeRuns, type ResumeHow } from '../run-notice-actions'
import { clockText, runFaultTitle } from '../run-fault-text'
import { bookingOf, lastFailedRun, lastSaidAt, runNoticeActs, runNotices, type RunNotice, type RunNoticeAct } from '../run-notices'
import { threadRefAction, threadRefActionKey } from '../thread-ref-actions'
import { threadLine } from '../thread-ref-text'
import type { SidebarThreadRow } from '../../data/sessions-sidebar'
import { useSidebar, useSidebarStarted } from './ProjectView'
import { ThreadFace } from './ThreadRefRow'
import s from './RunNotices.module.css'

const AGAIN_AFTER_RESET_MS = 500

export function RunNotices({ sessionId }: { sessionId: string }) {
  const t = useT()
  useSidebarStarted()
  const rows = useSidebar((st) => st.threads.get(sessionId))
  const closed = useClosedNotices((st) => st.faults)
  const bookings = useRunBookings()
  const { own, since } = useChatSourceOf(sessionId, useShallow((st) => ({
    own: st.overlay.length > 0 ? null : lastFailedRun(st.messages),
    since: st.overlay.length > 0 ? Number.POSITIVE_INFINITY : lastSaidAt(st.messages),
  })))
  const notices = useMemo(() => runNotices({ sessionId, own, since, rows, bookings, closed }), [sessionId, own, since, rows, bookings, closed])
  const asking = useMemo(() => [...(rows?.values() ?? [])].filter((row) => row.status === 'waiting-approval'), [rows])
  if (notices.length === 0 && asking.length === 0) return null
  return (
    <div className={s.wrap} data-composer-above="">
      <div className={s.notices} data-testid="run-notices">
        {asking.map((row) => <ApprovalLine key={row.id} projectId={sessionId} row={row} t={t} />)}
        {notices.map((notice) => <NoticeLine key={notice.key} sessionId={sessionId} notice={notice} t={t} />)}
      </div>
    </div>
  )
}

function useNowPast(at: number | null): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (at === null || at <= now) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(at - Date.now() + AGAIN_AFTER_RESET_MS, 60_000))
    return () => clearTimeout(timer)
  }, [at, now])
  return now
}

function stoppedText({ fault, here, threads }: RunNotice, t: TFn): string {
  const why = runFaultTitle(fault.kind, t)
  if (threads.length === 0) return why
  const who = threads.length > 2 ? t('runNotice.manyThreads', { n: threads.length }) : threads.map((title) => t('runNotice.threadName', { title })).join(t('runNotice.and'))
  return t(here ? 'runNotice.stoppedHereToo' : 'runNotice.stoppedThere', { why, who })
}

const ACT_TEXT = {
  resume: 'runNotice.retry',
  book: 'runNotice.book',
  swap: 'runNotice.swap',
  compact: 'runNotice.compact',
  key: 'runNotice.key',
} as const

function NoticeLine({ sessionId, notice, t }: { sessionId: string; notice: RunNotice; t: TFn }) {
  const { key, fault, sessionIds, runIds } = notice
  const now = useNowPast(fault.resetsAt)
  const [raw, setRaw] = useState(false)
  const providers = useProviderOptions(sessionId)
  const busy = useAsyncPending(resumeRuns, key)
  const acts = runNoticeActs(fault, now)
  const provider = providers.find((one) => one.id === fault.providerId)?.name ?? fault.providerId
  const waits = acts.main === 'book' && fault.resetsAt !== null ? t('runNotice.resetsAt', { time: clockText(fault.resetsAt, now) }) : null
  const size = fault.size === null ? null : t('runNotice.size', { asked: formatQuantity(fault.size.asked), limit: formatQuantity(fault.size.limit) })
  const facts = [provider, waits, size].filter(Boolean).join(' · ')

  const resume = (how: ResumeHow) => void resumeRuns.run({ key, sessionIds, runIds, how })
  const run: Readonly<Record<RunNoticeAct, () => void>> = {
    resume: () => resume({ kind: 'now' }),
    book: () => fault.resetsAt !== null && resume({ kind: 'at', at: fault.resetsAt }),
    swap: () => composerStoreFor(sessionId).getState().pickModelFor((picked, model) => resume({ kind: 'model', provider: picked, model })),
    compact: () => resume({ kind: 'compact' }),
    key: () => openSettingsPage('models'),
  }
  const label = (act: RunNoticeAct, main: boolean) => {
    if (act === 'swap' && main) return t('runNotice.swapAndGo')
    if (act === 'resume' && (fault.kind === 'quota' || fault.kind === 'interrupted')) return t('runNotice.resume')
    return t(ACT_TEXT[act])
  }

  return (
    <div className={s.line} role="status" data-testid={`run-notice-${fault.kind}`}>
      <ThreadFace status="failed" tone={runFaultTone(fault.kind)} still />
      <div className={s.words}>
        <span className={s.title}>{stoppedText(notice, t)}</span>
        <span className={s.text}>
          {facts !== '' && `${facts} · `}
          <ButtonBase className={s.why} aria-expanded={raw} onClick={() => setRaw(!raw)}>{t('runNotice.detail')}</ButtonBase>
        </span>
      </div>
      <div className={s.acts}>
        <Button variant="ghost" className={s.act} disabled={busy} onClick={run[acts.other]}>{label(acts.other, false)}</Button>
        <AsyncButton variant="primary" className={s.main} action={resumeRuns} pendingKey={key} pendingLabel={t('runNotice.working')} onClick={run[acts.main]}>
          {label(acts.main, true)}
        </AsyncButton>
      </div>
      <IconButton className={s.end} size="xs" icon={X} label={t('threadRefs.close')} testId="run-notice-close" onClick={() => useClosedNotices.getState().closeFaults(runIds)} />
      {raw && <div className={s.raw}>{fault.message}</div>}
    </div>
  )
}

function ApprovalLine({ projectId, row, t }: { projectId: string; row: SidebarThreadRow; t: TFn }) {
  const allowing = useAsyncPending(threadRefAction, threadRefActionKey(row.id, 'allow'))
  const denying = useAsyncPending(threadRefAction, threadRefActionKey(row.id, 'deny'))
  const wants = threadLine({ key: row.id, status: row.status, title: row.title, ordinal: row.ordinal, row, model: null, reply: null, unopened: null, reopening: false }, t)
  return (
    <div className={s.line} role="status" data-testid={`thread-ask-${row.id}`}>
      <ThreadFace status="waiting-approval" still />
      <div className={s.words}>
        <span className={s.title}>{wants}</span>
        <span className={s.text}>{row.title ?? `T${row.ordinal}`}</span>
      </div>
      <div className={s.acts}>
        <AsyncButton variant="ghost" className={s.act} action={threadRefAction} pendingKey={threadRefActionKey(row.id, 'deny')} pendingLabel={t('runNotice.working')} disabled={allowing} onClick={() => void threadRefAction.run({ projectId, row, action: 'deny' })}>
          {t('threadRefs.deny')}
        </AsyncButton>
        <AsyncButton variant="primary" className={s.main} action={threadRefAction} pendingKey={threadRefActionKey(row.id, 'allow')} pendingLabel={t('runNotice.working')} disabled={denying} data-testid={`thread-ref-allow-${row.id}`} onClick={() => void threadRefAction.run({ projectId, row, action: 'allow' })}>
          {t('threadRefs.allow')}
        </AsyncButton>
      </div>
      {row.wants !== null && row.wants !== wants && <div className={s.raw} data-testid="thread-ask-raw">{row.wants}</div>}
    </div>
  )
}

export function BookingLine({ sessionId }: { sessionId: string }) {
  const t = useT()
  const rows = useSidebar((st) => st.threads.get(sessionId))
  const booking = bookingOf(sessionId, rows, useRunBookings())
  if (booking === null) return null
  return (
    <div className={s.booking} role="status" data-testid="run-booking">
      <span>{t('runNotice.booked', { time: clockText(booking.at, Date.now()) })}</span>
      <AsyncButton variant="ghost" className={s.cancel} action={cancelBooking} pendingLabel={t('runNotice.working')} onClick={() => void cancelBooking.run({ sessionIds: booking.sessionIds })}>
        {t('runNotice.cancel')}
      </AsyncButton>
    </div>
  )
}
