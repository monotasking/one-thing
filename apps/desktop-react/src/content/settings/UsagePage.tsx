import { CircleAlert } from '../../components/icons'
import { useEffect, useMemo, useState } from 'react'
import { formatUsd } from '../../composer/transitions'
import { useQueryHeld } from '../../data/kernel'
import { tokensOf, USAGE_RANGES, type UsageRangeDays, type UsageRow, type UsageView } from '../../data/usage-backend'
import { usageBackend } from '../../data/usage-source'
import { formatQuantity } from '../../format/quantity'
import { useT, type TFn } from '../../i18n'
import { Button } from '../../ui/Button'
import { HelpTip } from '../../ui/HelpTip'
import { Segmented } from '../../ui/Segmented'
import { Tooltip } from '../../ui/Tooltip'
import { Section } from './Section'
import shared from './Settings.module.css'
import s from './UsagePage.module.css'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../../ui/Alert'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/Table'

/**
 * 设置页「用量」(10-26;只有新后端有跨会话的用量读数,页表那一行 `nextOnly`;数据层 `data/usage-backend.ts`)。
 *
 * 照退役的旧用量面板的样子收成三块:①近 7 / 30 / 90 天三档;②合计三格(花费、token、请求)与每天一根柱子(token / 花费 两种看法,
 * 缺省 token —— 免费或没有价格的模型花费是 0,柱子会一根都没有;一个系列、一种颜色,左上角写最高那天的数当刻度,悬停一根柱子看那天的数);③分项表(按服务商 / 按模型),表头与行同一个栅格。旧面板的「订阅折算」「成本质量」
 * 两块新后端没有产地,不画。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:设置页只有 form 一种落点;读数的寿命归数据层(一段日子一格),来回切页不重拉;又记了一笔花费就后台对账,屏上不闪。
 * 换一档日子是换一把键:新那一格还没到时垫着上一档的数(`useQueryHeld`),不清屏。
 * UI 生命状态:首载一句「正在读取」;读不到一行原话与「重试」(有旧数时与旧数并陈);这段日子一次请求都没有就一句「没有用量」、
 * 不画空柱子;超量(90 天、几十个模型)柱子跟着变细,分项表纵向变长,名字单行截断。
 * UI 交互状态:三个分段器 rest / hover / focus(roving);柱子悬停出提示(不可聚焦 —— 同样的数在分项表与合计里都读得到)。
 */
export function UsagePage() {
  const t = useT()
  const backend = usageBackend()
  const [days, setDays] = useState<UsageRangeDays>(30)
  const [metric, setMetric] = useState<'cost' | 'tokens'>('tokens')
  const [by, setBy] = useState<'provider' | 'model'>('provider')
  const query = backend?.report(days)
  if (!backend || !query) return null
  return <UsageBody query={query} days={days} setDays={setDays} metric={metric} setMetric={setMetric} by={by} setBy={setBy} t={t} />
}

function UsageBody({
  query,
  days,
  setDays,
  metric,
  setMetric,
  by,
  setBy,
  t,
}: {
  query: NonNullable<ReturnType<NonNullable<ReturnType<typeof usageBackend>>['report']>>
  days: UsageRangeDays
  setDays: (days: UsageRangeDays) => void
  metric: 'cost' | 'tokens'
  setMetric: (metric: 'cost' | 'tokens') => void
  by: 'provider' | 'model'
  setBy: (by: 'provider' | 'model') => void
  t: TFn
}) {
  const { data, phase, error, inflight } = useQueryHeld(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  const empty = data !== undefined && data.total.requests === 0
  return (
    <>
      <Section titleKey="settings.pageUsage">
        <div className={s.bar}>
          <Segmented
            label={t('usage.rangeLabel')}
            value={String(days) as `${UsageRangeDays}`}
            onChange={(value) => setDays(Number(value) as UsageRangeDays)}
            options={USAGE_RANGES.map((value) => ({ value: String(value) as `${UsageRangeDays}`, label: t('usage.range', { days: value }) }))}
            data-testid="usage-range"
          />
        </div>
        {phase === 'initial' && !error && !data ? <div className={shared.sectionNote} role="status">{t('usage.loading')}</div> : null}
        {error ? (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{t('usage.loadFailed')}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
            <AlertAction>
              <Button size="xs" disabled={inflight} onClick={() => void query.refetch()}>{t('usage.retry')}</Button>
            </AlertAction>
          </Alert>
        ) : null}
        {empty ? <div className={shared.sectionNote} data-testid="usage-empty">{t('usage.empty')}</div> : null}
        {data && !empty ? (
          <>
            <Totals view={data} t={t} />
            <DailyChart view={data} days={days} metric={metric} setMetric={setMetric} t={t} />
          </>
        ) : null}
      </Section>
      {data && !empty ? (
        <Section titleKey="usage.breakdown">
          <div className={s.bar}>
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
          </div>
          <BreakdownTable rows={by === 'provider' ? data.byProvider : data.byModel} t={t} />
        </Section>
      ) : null}
    </>
  )
}

const usd = (value: number) => `$${formatUsd(value)}`

function Totals({ view, t }: { view: UsageView; t: TFn }) {
  const { total } = view
  return (
    <div className={s.totals} data-testid="usage-totals">
      <div className={s.stat}>
        <span className={s.statLabel}>
          {t('usage.cost')}
          <HelpTip content={t('usage.costHelp')} />
        </span>
        <span className={s.statValue} data-testid="usage-total-cost">{usd(total.usd)}</span>
        {total.unpriced > 0 ? <span className={s.statSub}>{t('usage.unpriced', { count: total.unpriced })}</span> : null}
      </div>
      <div className={s.stat}>
        <span className={s.statLabel}>{t('usage.tokens')}</span>
        <span className={s.statValue} data-testid="usage-total-tokens">{formatQuantity(tokensOf(total))}</span>
        <span className={s.statSub}>{t('usage.tokenSplit', { input: formatQuantity(total.inputTokens), output: formatQuantity(total.outputTokens) })}</span>
      </div>
      <div className={s.stat}>
        <span className={s.statLabel}>{t('usage.requests')}</span>
        <span className={s.statValue} data-testid="usage-total-requests">{total.requests}</span>
      </div>
    </div>
  )
}

/** 一天的柱子高度(占最高那天的几成,0–1)与悬停那句。 */
function barsOf(rows: readonly UsageRow[], metric: 'cost' | 'tokens', t: TFn): { max: string | null; bars: Array<{ key: string; share: number; tip: string }> } {
  const valueOf = (row: UsageRow) => (metric === 'cost' ? row.usd : tokensOf(row))
  const shown = (value: number) => (metric === 'cost' ? usd(value) : formatQuantity(value))
  const max = rows.reduce((top, row) => Math.max(top, valueOf(row)), 0)
  return {
    max: max > 0 ? shown(max) : null,
    bars: rows.map((row) => {
      const value = valueOf(row)
      return { key: row.key, share: max > 0 ? value / max : 0, tip: t('usage.barTip', { day: row.key, value: shown(value) }) }
    }),
  }
}

function DailyChart({
  view,
  days,
  metric,
  setMetric,
  t,
}: {
  view: UsageView
  days: UsageRangeDays
  metric: 'cost' | 'tokens'
  setMetric: (metric: 'cost' | 'tokens') => void
  t: TFn
}) {
  const { max, bars } = useMemo(() => barsOf(view.days, metric, t), [view.days, metric, t])
  const metricName = t(metric === 'cost' ? 'usage.cost' : 'usage.tokens')
  return (
    <div className={s.chartBlock}>
      <div className={s.chartHead}>
        <span className={s.chartTitle}>{t('usage.daily')}</span>
        <Segmented
          label={t('usage.metric')}
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'tokens', label: t('usage.tokens') },
            { value: 'cost', label: t('usage.cost') },
          ]}
          data-testid="usage-metric"
        />
      </div>
      <div className={s.axisMax} aria-hidden="true" data-testid="usage-chart-max">{max === null ? t('usage.nothing') : t('usage.peak', { value: max })}</div>
      <div className={s.chart} role="img" aria-label={t('usage.chartLabel', { days, metric: metricName })} data-testid="usage-chart">
        {bars.map((bar) => (
          <Tooltip key={bar.key} content={bar.tip}>
            <span className={s.slot} data-day={bar.key}>
              <span className={s.barFill} style={{ height: `${Math.round(bar.share * 1000) / 10}%` }} />
            </span>
          </Tooltip>
        ))}
      </div>
      <div className={s.axis} aria-hidden="true">
        <span>{view.from.slice(5)}</span>
        <span>{view.to.slice(5)}</span>
      </div>
    </div>
  )
}

function BreakdownTable({ rows, t }: { rows: readonly UsageRow[]; t: TFn }) {
  return (
    <div className={s.table} data-testid="usage-breakdown">
      <Table aria-label={t('usage.breakdown')}>
        <TableHeader>
          <TableRow>
            <TableHead className={s.first}>{t('usage.colName')}</TableHead>
            <TableHead className={s.num}>{t('usage.cost')}</TableHead>
            <TableHead className={s.num}>{t('usage.tokens')}</TableHead>
            <TableHead className={`${s.num} ${s.last}`}>{t('usage.requests')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key} data-testid="usage-row" data-usage-key={row.key}>
              <TableCell className={`${s.first} ${s.name}`}>{row.label}</TableCell>
              <TableCell className={s.num}>{usd(row.usd)}</TableCell>
              <TableCell className={s.num}>{formatQuantity(tokensOf(row))}</TableCell>
              <TableCell className={`${s.num} ${s.last}`}>{row.requests}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
