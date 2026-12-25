import { useEffect, useMemo, useRef, useState } from 'react'
import { formatUsd } from '../../composer/transitions'
import { useQueryHeld } from '../../data/kernel'
import { cacheHitPctOfTokens, tokensOf, USAGE_RANGES, type UsageRangeDays, type UsageRow, type UsageTotals, type UsageView } from '../../data/usage-backend'
import { usageBackend } from '../../data/usage-source'
import { formatQuantity } from '../../format/quantity'
import { resolveLang, useT, type TFn } from '../../i18n'
import { useStageStore } from '../../stage/store'
import { useRoving } from '../../ui/a11y/roving'
import { ButtonBase } from '../../ui/ButtonBase'
import { RowGroup } from '../../ui/RowGroup'
import { Segmented } from '../../ui/Segmented'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/Table'
import { Tooltip } from '../../ui/Tooltip'
import { LoadFailed } from './LoadFailed'
import { SettingsBlock, SettingsPage } from './SettingsPage'
import shared from './SettingsLayout.module.css'
import s from './UsagePage.module.css'

type Metric = 'cost' | 'tokens'

export function UsagePage() {
  const backend = usageBackend()
  const [days, setDays] = useState<UsageRangeDays>(30)
  const query = backend?.report(days)
  return query ? <UsageBody query={query} days={days} setDays={setDays} /> : null
}

function UsageBody({
  query,
  days,
  setDays,
}: {
  query: ReturnType<NonNullable<ReturnType<typeof usageBackend>>['report']>
  days: UsageRangeDays
  setDays: (days: UsageRangeDays) => void
}) {
  const t = useT()
  const [metric, setMetric] = useState<Metric>('cost')
  const { data, phase, error, inflight } = useQueryHeld(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  return (
    <SettingsPage
      titleKey="settings.pageUsage"
      actions={
        <Segmented
          label={t('usage.rangeLabel')}
          value={String(days) as `${UsageRangeDays}`}
          onChange={(value) => setDays(Number(value) as UsageRangeDays)}
          options={USAGE_RANGES.map((value) => ({ value: String(value) as `${UsageRangeDays}`, label: t('usage.range', { days: value }) }))}
          data-testid="usage-range"
        />
      }
    >
      {phase === 'initial' && !error && !data ? <p className={shared.quiet} role="status">{t('usage.loading')}</p> : null}
      {error ? <LoadFailed title={t('usage.loadFailed')} error={error} retryLabel={t('usage.retry')} busy={inflight} onRetry={() => void query.refetch()} /> : null}
      {data && data.total.requests === 0 ? <p className={shared.blank} data-testid="usage-empty">{t('usage.empty')}</p> : null}
      {data && data.total.requests > 0 ? (
        <>
          <div className={s.overview}>
            <Totals total={data.total} metric={metric} setMetric={setMetric} t={t} />
            <DailyChart view={data} days={days} metric={metric} t={t} />
          </div>
          <Breakdown view={data} t={t} />
        </>
      ) : null}
    </SettingsPage>
  )
}

const usd = (value: number) => `$${formatUsd(value)}`

function cacheHitText(totals: UsageTotals, t: TFn): string {
  const pct = cacheHitPctOfTokens(totals)
  return pct === null ? '—' : t('meter.cacheValue', { pct })
}

function Totals({ total, metric, setMetric, t }: { total: UsageTotals; metric: Metric; setMetric: (metric: Metric) => void; t: TFn }) {
  const ref = useRef<HTMLDivElement>(null)
  useRoving(ref, { axis: 'horizontal' })
  const choices: ReadonlyArray<{ id: Metric; label: string; value: string }> = [
    { id: 'cost', label: t('usage.cost'), value: usd(total.usd) },
    { id: 'tokens', label: t('usage.tokens'), value: formatQuantity(tokensOf(total)) },
  ]
  return (
    <div className={s.totals} data-testid="usage-totals">
      <div ref={ref} className={s.pair} role="radiogroup" aria-label={t('usage.metric')} data-testid="usage-metric">
        {choices.map((one) => (
          <ButtonBase key={one.id} className={s.stat} role="radio" aria-checked={metric === one.id} data-roving-item="" data-metric={one.id} onClick={() => setMetric(one.id)}>
            <span className={s.statLabel}>{one.label}</span>
            <span className={s.statValue} data-testid={`usage-total-${one.id}`}>{one.value}</span>
          </ButtonBase>
        ))}
      </div>
      <div className={s.pair}>
        <div className={s.stat}>
          <span className={s.statLabel}>{t('meter.cache')}</span>
          <span className={s.statValue} data-testid="usage-total-cache">{cacheHitText(total, t)}</span>
        </div>
        <div className={s.stat}>
          <span className={s.statLabel}>{t('usage.requests')}</span>
          <span className={s.statValue} data-testid="usage-total-requests">{total.requests}</span>
        </div>
      </div>
    </div>
  )
}

function barsOf(rows: readonly UsageRow[], metric: 'cost' | 'tokens', t: TFn, dayOf: (key: string) => string): { max: string | null; bars: Array<{ key: string; share: number; tip: string }> } {
  const valueOf = (row: UsageRow) => (metric === 'cost' ? row.usd : tokensOf(row))
  const shown = (value: number) => (metric === 'cost' ? usd(value) : formatQuantity(value))
  const max = rows.reduce((top, row) => Math.max(top, valueOf(row)), 0)
  return {
    max: max > 0 ? shown(max) : null,
    bars: rows.map((row) => {
      const value = valueOf(row)
      return { key: row.key, share: max > 0 ? value / max : 0, tip: t('usage.barTip', { day: dayOf(row.key), value: shown(value) }) }
    }),
  }
}

function useDayText(): (key: string) => string {
  const locale = useStageStore((st) => st.locale)
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(resolveLang(locale), { month: 'short', day: 'numeric', timeZone: 'UTC' })
    return (key: string) => format.format(new Date(`${key}T00:00:00Z`))
  }, [locale])
}

function DailyChart({ view, days, metric, t }: { view: UsageView; days: UsageRangeDays; metric: Metric; t: TFn }) {
  const dayOf = useDayText()
  const { max, bars } = useMemo(() => barsOf(view.days, metric, t, dayOf), [view.days, metric, t, dayOf])
  return (
    <div>
      <div className={s.axis} aria-hidden="true" data-testid="usage-chart-max">{max ?? t('usage.nothing')}</div>
      <div className={s.chart} role="img" aria-label={t('usage.chartLabel', { days, metric: t(metric === 'cost' ? 'usage.cost' : 'usage.tokens') })} data-testid="usage-chart">
        {bars.map((bar) => (
          <Tooltip key={bar.key} content={bar.tip}>
            <span className={s.slot} data-day={bar.key}>
              <span className={s.barFill} style={{ height: `${Math.round(bar.share * 1000) / 10}%` }} />
            </span>
          </Tooltip>
        ))}
      </div>
      <div className={s.axis} aria-hidden="true">
        <span>{dayOf(view.from)}</span>
        <span>{dayOf(view.to)}</span>
      </div>
    </div>
  )
}

function Breakdown({ view, t }: { view: UsageView; t: TFn }) {
  const [by, setBy] = useState<'provider' | 'model'>('provider')
  const rows = by === 'provider' ? view.byProvider : view.byModel
  const top = rows.reduce((most, row) => Math.max(most, row.usd), 0)
  const unpriced = view.total.unpriced
  return (
    <SettingsBlock
      title={t('usage.breakdown')}
      help={t('usage.costHelp')}
      actions={
        <Segmented
          label={t('usage.breakdown')}
          value={by}
          onChange={setBy}
          options={[
            { value: 'provider', label: t('usage.byProvider') },
            { value: 'model', label: t('usage.byModel') },
          ]}
          data-testid="usage-by"
        />
      }
    >
      <RowGroup data-testid="usage-breakdown">
        <Table aria-label={t('usage.breakdown')}>
          <TableHeader>
            <TableRow>
              <TableHead className={s.first}>{t(by === 'provider' ? 'usage.byProvider' : 'usage.byModel')}</TableHead>
              <TableHead className={s.num}>{t('usage.cost')}</TableHead>
              <TableHead className={s.num}>{t('usage.tokens')}</TableHead>
              <TableHead className={s.num}>{t('meter.cache')}</TableHead>
              <TableHead className={`${s.num} ${s.last}`}>{t('usage.requests')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key} data-testid="usage-row" data-usage-key={row.key}>
                <TableCell className={s.first}>
                  <Tooltip content={row.label}><span className={s.name}>{row.label}</span></Tooltip>
                  {top > 0 && row.usd > 0 ? <span className={s.share} style={{ width: `${(row.usd / top) * 100}%` }} aria-hidden="true" /> : null}
                </TableCell>
                <TableCell className={s.num}>{usd(row.usd)}</TableCell>
                <TableCell className={s.num}>{formatQuantity(tokensOf(row))}</TableCell>
                <TableCell className={s.num}>{cacheHitText(row, t)}</TableCell>
                <TableCell className={`${s.num} ${s.last}`}>{row.requests}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </RowGroup>
      {unpriced > 0 ? <p className={s.unpriced}>{t('usage.unpriced', { count: unpriced })}</p> : null}
    </SettingsBlock>
  )
}
