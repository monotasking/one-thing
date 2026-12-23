import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../ui/Button'
import { ButtonBase } from '../ui/ButtonBase'
import { Segmented } from '../ui/Segmented'
import type { SegmentedOption } from '../ui/Segmented'
import { StatusDot } from '../ui/StatusDot'
import type { StatusDotTone } from '../ui/StatusDot'
import { serializeNotifications, useNotifyStore } from '../services/notify-store'
import type { NotifyLevel, NotifyRecord } from '../services/notify-store'
import { useSessionTime } from '../expose/components/session-time'
import { usePanelVisibility } from './visibility'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { announce } from '../ui/a11y/live-region'
import { useT } from '../i18n'
import type { MessageKey, TFn } from '../i18n'
import s from './NotificationsPanel.module.css'
import { Empty, EmptyHeader, EmptyTitle } from '../ui/Empty'


export type NotifyFilter = 'all' | 'warn' | 'error'
export type DayBucket = 'today' | 'yesterday' | 'earlier'

const FILTERS: NotifyFilter[] = ['all', 'warn', 'error']

const FILTER_LABELS: Record<NotifyFilter, MessageKey> = {
  all: 'notify.filterAll',
  warn: 'notify.filterWarn',
  error: 'notify.filterError',
}

const BUCKET_LABELS: Record<DayBucket, MessageKey> = {
  today: 'notify.today',
  yesterday: 'notify.yesterday',
  earlier: 'notify.earlier',
}

const DOT_TONE: Record<NotifyLevel, StatusDotTone> = {
  success: 'ok',
  info: 'info',
  warn: 'warn',
  error: 'bad',
  silent: 'off',
}

export function filterRecords(
  items: readonly NotifyRecord[],
  filter: NotifyFilter,
): NotifyRecord[] {
  if (filter === 'all') return items.slice()
  return items.filter((x) => x.level === filter)
}

export function dayBucket(time: number, now: number): DayBucket {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  if (time >= startOfToday) return 'today'
  const startOfYesterday = new Date(startOfToday).setDate(new Date(startOfToday).getDate() - 1)
  return time >= startOfYesterday ? 'yesterday' : 'earlier'
}

export interface DayGroup {
  bucket: DayBucket
  items: NotifyRecord[]
}

export function groupByDay(items: readonly NotifyRecord[], now: number): DayGroup[] {
  const groups: DayGroup[] = []
  for (const item of items) {
    const bucket = dayBucket(item.time, now)
    const last = groups[groups.length - 1]
    if (last && last.bucket === bucket) last.items.push(item)
    else groups.push({ bucket, items: [item] })
  }
  return groups
}

export function NotificationsPanel() {
  const t = useT()
  const { visible, interactive } = usePanelVisibility()
  const items = useNotifyStore((st) => st.items)
  const markAllRead = useNotifyStore((st) => st.markAllRead)
  const clear = useNotifyStore((st) => st.clear)
  const act = useNotifyStore((st) => st.act)
  const [filter, setFilter] = useState<NotifyFilter>('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const timeOf = useSessionTime()
  const [copied, setCopied] = useState<boolean | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const copyAll = () => {
    const text = serializeNotifications(items)
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
    const write = clipboard?.writeText
      ? clipboard.writeText(text).then(() => true, () => false)
      : Promise.resolve(false)
    void write.then((ok) => {
      announce(t(ok ? 'common.copied' : 'common.copyFailed'))
      setCopied(ok)
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(null), COPY_FEEDBACK_MS)
    })
  }

  useEffect(() => {
    if (visible && interactive) act()
  }, [visible, interactive, act, items])

  const toggleOpen = useCallback((id: string) => {
    setOpenId((current) => (current === id ? null : id))
  }, [])

  const shown = useMemo(() => filterRecords(items, filter), [items, filter])
  const groups = useMemo(() => groupByDay(shown, Date.now()), [shown])

  const options: Array<SegmentedOption<NotifyFilter>> = FILTERS.map((value) => ({
    value,
    label: t(FILTER_LABELS[value]),
  }))

  return (
    <div className={s.panel} data-testid="notifications-panel">
      <div className={s.head}>
        <h2 className="visually-hidden">{t('item.notifications')}</h2>
        <Segmented
          options={options}
          value={filter}
          onChange={setFilter}
          label={t('notify.filterLabel')}
        />
        <span className={s.spacer} />
        <Button variant="ghost" onClick={copyAll} disabled={items.length === 0}>
          {copied === null ? t('notify.copyAll') : t(copied ? 'common.copied' : 'common.copyFailed')}
        </Button>
        <Button variant="ghost" onClick={markAllRead} disabled={items.length === 0}>
          {t('notify.markAllRead')}
        </Button>
        <Button variant="ghost" onClick={clear} disabled={items.length === 0}>
          {t('notify.clear')}
        </Button>
      </div>

      <div className={s.body}>
        {groups.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t('notify.empty')}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          groups.map((group, i) => (
            <section key={`${group.bucket}-${i}`} className={s.group}>
              
              <h3 className={s.bucketLabel}>{t(BUCKET_LABELS[group.bucket])}</h3>
              {group.items.map((record) => (
                <NotificationRow
                  key={record.id}
                  record={record}
                  open={openId === record.id}
                  onToggle={toggleOpen}
                  timeOf={timeOf}
                  t={t}
                />
              ))}
            </section>
          ))
        )}
      </div>

      
      <div className={s.foot}>
        
        <ButtonBase className={s.footLink} disabled>
          {t('notify.openLog')}
        </ButtonBase>
      </div>
    </div>
  )
}

const NotificationRow = memo(function NotificationRow({
  record,
  open,
  onToggle,
  timeOf,
  t,
}: {
  record: NotifyRecord
  open: boolean
  onToggle: (id: string) => void
  timeOf: (time: number) => string
  t: TFn
}) {
  return (
    <div className={s.item}>
      <ButtonBase
        className={s.row}
        data-testid="notify-row"
        aria-expanded={record.detail ? open : undefined}
        onClick={() => onToggle(record.id)}
      >
        
        <StatusDot tone={DOT_TONE[record.level]} className={s.levelDot} />
        <span className={record.read ? s.rowTitle : `${s.rowTitle} ${s.unread}`}>
          {record.title}
        </span>
        {record.count > 1 && (
          <span className={s.repeat}>{t('notify.repeat', { count: record.count })}</span>
        )}
        {record.body ? <span className={s.rowBody}>{record.body}</span> : null}
        <span className={s.source}>{record.source}</span>
        <span className={s.time}>{timeOf(record.time)}</span>
      </ButtonBase>
      {open && record.detail ? <pre className={s.detail}>{record.detail}</pre> : null}
    </div>
  )
})
