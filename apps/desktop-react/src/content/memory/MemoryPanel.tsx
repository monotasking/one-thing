import { CircleAlert } from '../../components/icons'
import { useEffect, useState } from 'react'
import { AsyncButton } from '../../ui/AsyncButton'
import { Card } from '../../ui/Card'
import { GroupHead } from '../../ui/GroupHead'
import { Meter, type MeterTone } from '../../ui/Meter'
import { StatusDot, type StatusDotTone } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import { announce } from '../../ui/a11y/live-region'
import { useMutation, useQuery } from '../../data/kernel'
import { memoryReportQuery, memoryTrimMutation } from '../../data/memory-source'
import { formatBytes } from '../../format/quantity'
import { useT } from '../../i18n'
import type { TFn } from '../../i18n'
import type { MemoryHolderReport, MemoryReportResponse, MemoryTrimReport } from '@shared/ipc/memory'
import { usePanelVisibility } from '../visibility'
import {
  MEMORY_POLL_MS,
  appendSample,
  categoryColorVar,
  categoryHintKey,
  categoryLabelKey,
  formatShare,
  groupByCategory,
  holderDetailParts,
  holderFill,
  holderUnitKey,
  meterScale,
  pressureLabelKey,
  pressureTone,
  type CategoryGroup,
  type MemorySample,
} from './memory-model'
import { MemoryTrend } from './MemoryTrend'
import s from './MemoryPanel.module.css'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'
import { Alert, AlertDescription } from '../../ui/Alert'

export function MemoryPanel() {
  const t = useT()
  const { visible } = usePanelVisibility()
  const { data, error, phase } = useQuery(memoryReportQuery)
  const trim = useMutation(memoryTrimMutation)
  const [lastTrim, setLastTrim] = useState<MemoryTrimReport | undefined>(undefined)
  const [history, setHistory] = useState<MemorySample[]>([])

  useEffect(() => {
    if (!visible) return
    void memoryReportQuery.refetch()
    const timer = setInterval(() => void memoryReportQuery.refetch(), MEMORY_POLL_MS)
    return () => clearInterval(timer)
  }, [visible])

  const capturedAt = data?.capturedAt
  const totalBytes = data?.totalBytes
  useEffect(() => {
    if (capturedAt === undefined || totalBytes === undefined || totalBytes === null) return
    setHistory(prev => appendSample(prev, { at: capturedAt, bytes: totalBytes }))
  }, [capturedAt, totalBytes])

  const release = async (): Promise<void> => {
    const result = await memoryTrimMutation.run('hard')
    if (!result) return
    setLastTrim(result)
    announce(trimLine(t, result))
  }

  return (
    <section className={s.panel} aria-labelledby="memory-panel-title" data-testid="memory-panel">
      <header className={s.head}>
        <h2 id="memory-panel-title" className="visually-hidden">{t('item.memory')}</h2>
        <span className={s.spacer} />
        <Tooltip content={t('memory.releaseHint')}>
          <AsyncButton
            action={memoryTrimMutation}
            pendingLabel={t('memory.releasing')}
            size="sm"
            onClick={() => void release()}
          >
            {t('memory.release')}
          </AsyncButton>
        </Tooltip>
      </header>

      <div className={s.body}>
        {error ? (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{t('memory.readFailed', { reason: error })}</AlertDescription>
          </Alert>
        ) : null}
        {trim.error ? (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{t('memory.releaseFailed', { reason: trim.error })}</AlertDescription>
          </Alert>
        ) : null}

        {!data ? (
          phase === 'initial' || !error ? <p className={s.none}>{t('memory.loading')}</p> : null
        ) : (
          <>
            <Overview t={t} data={data} lastTrim={lastTrim} />

            <Card
              className={s.section} size="md"
              title={t('memory.trend')}
              note={t('memory.trendWindow')}
            >
              <MemoryTrend history={history} budget={data.budget} />
            </Card>

            <Processes t={t} groups={groupByCategory(data.processes)} />

            <Card className={s.section} size="md" title={t('memory.holders')} note={t('memory.holdersHint')} notePlacement="below">
              <ul className={s.holders}>
                {data.holders.map(holder => <HolderRow key={holder.id} t={t} holder={holder} />)}
              </ul>
            </Card>
          </>
        )}
      </div>
    </section>
  )
}


function Overview({ t, data, lastTrim }: { t: TFn; data: MemoryReportResponse; lastTrim: MemoryTrimReport | undefined }) {
  const tone = pressureTone(data)
  const scale = meterScale(data)
  const [value, unit] = splitBytes(data.totalBytes)
  const groups = groupByCategory(data.processes)
  return (
    <Card className={s.section} size="md" aria-label={t('memory.overview')}>
      <div className={s.heroRow}>
        <div className={s.heroBlock}>
          <span className={s.heroLabel}>{t('memory.totalLabel')}</span>
          <p className={s.hero} data-testid="memory-total">
            {data.totalBytes === null ? (
              <span className={s.heroUnknown}>{t('memory.totalUnknown')}</span>
            ) : (
              <>
                <span className={s.heroValue}>{value}</span>
                <span className={s.heroUnit}>{unit}</span>
              </>
            )}
          </p>
        </div>
        <span className={s.pressure} data-tone={tone}>
          <StatusDot tone={tone} />
          {t(pressureLabelKey(tone))}
        </span>
      </div>

      
      <Meter
        className={s.budgetMeter}
        label={t('memory.budgetLabel')}
        max={scale.max}
        {...(data.totalBytes === null ? {} : { value: data.totalBytes, valueText: formatBytes(data.totalBytes) })}
        tone={meterTone(tone)}
        ticks={[
          { at: data.budget.softBytes, label: `${t('memory.softLine')} ${formatBytes(data.budget.softBytes)}` },
          { at: data.budget.hardBytes, label: `${t('memory.hardLine')} ${formatBytes(data.budget.hardBytes)}` },
        ]}
      />

      {groups.length > 0 ? <Composition t={t} groups={groups} /> : null}

      {data.partial || lastTrim ? (
        <p className={s.meta}>
          {[data.partial ? t('memory.partial') : undefined, lastTrim ? trimLine(t, lastTrim) : undefined]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ) : null}
    </Card>
  )
}


function Composition({ t, groups }: { t: TFn; groups: CategoryGroup[] }) {
  return (
    <div className={s.composition}>
      <span className={s.heroLabel} id="memory-composition-title">{t('memory.composition')}</span>
      
      <div className={s.stack} aria-hidden="true">
        {groups.map(group => (
          <Tooltip key={group.category} content={`${t(categoryLabelKey(group.category))} · ${formatBytes(group.bytes)} · ${formatShare(group.share)}`}>
            <span
              className={s.stackSegment}
              style={{ flexGrow: group.bytes, background: categoryColorVar(group.category) }}
            />
          </Tooltip>
        ))}
      </div>
      <ul className={s.legend} aria-labelledby="memory-composition-title">
        {groups.map(group => (
          <li key={group.category} className={s.legendItem}>
            <span className={s.swatch} style={{ background: categoryColorVar(group.category) }} aria-hidden="true" />
            <Tooltip content={t(categoryHintKey(group.category))}>
              <span className={s.legendName}>{t(categoryLabelKey(group.category))}</span>
            </Tooltip>
            <span className={s.legendValue}>{formatBytes(group.bytes)}</span>
            <span className={s.legendShare}>{formatShare(group.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}


function Processes({ t, groups }: { t: TFn; groups: CategoryGroup[] }) {
  const largest = groups.reduce((max, group) => Math.max(max, ...group.processes.map(row => row.bytes ?? 0)), 0)
  const count = groups.reduce((sum, group) => sum + group.processes.length, 0)
  return (
    <Card className={s.section} size="md" title={t('memory.processes')} note={t('memory.processCount', { count })}>
      {groups.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t('memory.noProcesses')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className={s.groups}>
          {groups.map(group => (
            <div key={group.category} className={s.group}>
              <GroupHead
                label={(
                  <span className={s.groupName}>
                    <span className={s.swatch} style={{ background: categoryColorVar(group.category) }} aria-hidden="true" />
                    {t(categoryLabelKey(group.category))}
                  </span>
                )}
                note={formatBytes(group.bytes)}
              />
              <ul className={s.rows} aria-label={t(categoryLabelKey(group.category))}>
                {group.processes.map(row => (
                  <li key={row.pid} className={s.row} data-testid="memory-process-row">
                    <Tooltip content={`${row.name} · pid ${row.pid}`}>
                      <span className={s.nameText} data-testid="memory-process-name">{displayName(t, row.name)}</span>
                    </Tooltip>
                    
                    <span className={s.mini} aria-hidden="true">
                      <span
                        className={s.miniFill}
                        style={{
                          width: `${largest > 0 && row.bytes !== null ? (row.bytes / largest) * 100 : 0}%`,
                          background: categoryColorVar(group.category),
                        }}
                      />
                    </span>
                    <span className={s.bytes}>
                      {row.bytes === null ? t('memory.unmeasured') : formatBytes(row.bytes)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function HolderRow({ t, holder }: { t: TFn; holder: MemoryHolderReport }) {
  const fill = holderFill(holder)
  const parts = holderDetailParts(holder)
  const detail = holder.error
    ?? (parts.length > 0 ? parts.map(part => t(part.key, { count: part.value })).join(' · ') : undefined)
  return (
    <li className={s.holder} data-testid="memory-holder-row">
      <div className={s.holderText}>
        <Tooltip content={holder.id}>
          <span className={s.holderName}>{holder.label}</span>
        </Tooltip>
        {detail ? <span className={holder.error ? s.holderError : s.holderDetail}>{detail}</span> : null}
      </div>
      <div className={s.holderSide}>
        <span className={s.holderReadout}>{holderReadout(t, holder)}</span>
        {fill === undefined || holder.limit?.entries === undefined ? null : (
          <Meter
            className={s.holderMeter}
            size="sm"
            label={t('memory.holderFill', { name: holder.label })}
            value={holder.entries}
            max={holder.limit.entries}
            valueText={holderReadout(t, holder)}
          />
        )}
      </div>
    </li>
  )
}


function meterTone(tone: StatusDotTone): MeterTone {
  if (tone === 'bad') return 'danger'
  if (tone === 'warn') return 'warn'
  return 'accent'
}

function splitBytes(bytes: number | null): [string, string] {
  if (bytes === null) return ['', '']
  const text = formatBytes(bytes)
  const at = text.lastIndexOf(' ')
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)]
}

function displayName(t: TFn, name: string): string {
  if (name === 'core') return t('memory.nameCore')
  if (name.startsWith('network.mojom')) return t('memory.nameNetwork')
  if (name.startsWith('audio.mojom')) return t('memory.nameAudio')
  if (name.startsWith('storage.mojom')) return t('memory.nameStorage')
  return name
}

function countText(t: TFn, count: number, unit: string): string {
  const key = holderUnitKey(unit)
  return key ? t(key, { count }) : `${count} ${unit}`
}

function holderReadout(t: TFn, holder: MemoryHolderReport): string {
  const limit = holder.limit?.entries
  const count = limit === undefined ? countText(t, holder.entries, holder.unit) : `${holder.entries} / ${countText(t, limit, holder.unit)}`
  return holder.bytes === undefined ? count : `${count} · ${formatBytes(holder.bytes)}`
}

function trimLine(t: TFn, result: MemoryTrimReport): string {
  return t('memory.released', { count: result.releasedEntries, bytes: formatBytes(result.releasedBytes) })
}
