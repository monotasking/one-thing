import { useEffect, useMemo, useState } from 'react'
import { extensionDisplayName } from '../../data/extension-name'
import type { ExtensionCondition, ExtensionRowFacts, ExtensionsBackend } from '../../data/extensions-backend'
import { extensionsBackend } from '../../data/extensions-source'
import { externalBackend } from '../../data/external-source'
import type { NextExternalBackend } from '../../data/next/external-next'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { resolveLang, useT, type TFn } from '../../i18n'
import { useStageStore } from '../../stage/store'
import { AsyncButton } from '../../ui/AsyncButton'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Switch } from '../../ui/Switch'
import { useCurrentSpaceId } from '../../workspace/current'
import { takeExtensionLink, useExtensionLink } from './extension-link'
import { EXTENSION_GROUPS, extensionFaceOf } from './extension-panels'
import { ExtensionSectionForm, NothingToSet } from './ExtensionSectionForm'
import { extensionSummary } from './extension-words'
import { ExternalDetail, externalItemOf } from './ExternalDetail'
import { LoadFailed } from './LoadFailed'
import { DetailHead, Roster, type RosterItem, type RosterTone } from './Roster'
import { useSettingsNav } from './store'
import s from './SettingsLayout.module.css'

export function ExtensionsPage() {
  const backend = extensionsBackend()
  const external = externalBackend()
  return backend && external ? <Extensions backend={backend} external={external} /> : null
}

function worthListing(row: ExtensionRowFacts): boolean {
  if (row.tier !== 'builtin' || row.condition.kind !== 'ok') return true
  const face = extensionFaceOf(row)
  return !face.setOnAnotherPage && (face.render !== undefined || row.enabled !== null)
}

function conditionText(t: TFn, condition: ExtensionCondition, timeOf: (ms: number) => string, now: number): string {
  switch (condition.kind) {
    case 'ok': return ''
    case 'paused': return condition.until !== null && condition.until > now ? t('extensions.pausedUntil', { time: timeOf(condition.until) }) : t('extensions.pausedRetrying')
    case 'stopped': return t('extensions.stopped')
    case 'replaced': return t('extensions.replacedBy', { name: condition.by })
    case 'unavailable': return t('extensions.unavailable')
    case 'notRunning': return t('extensions.notRunning')
  }
}

const CONDITION_TONES: Record<ExtensionCondition['kind'], RosterTone | undefined> = {
  ok: undefined,
  paused: 'warn',
  stopped: 'danger',
  replaced: undefined,
  unavailable: undefined,
  notRunning: undefined,
}

const CONDITION_BRIEF = {
  paused: 'extensions.briefPaused',
  stopped: 'extensions.briefStopped',
  replaced: 'extensions.briefReplaced',
  unavailable: 'extensions.briefUnavailable',
  notRunning: 'extensions.notRunning',
} as const

function useTimeOf(): (ms: number) => string {
  const locale = useStageStore((st) => st.locale)
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(resolveLang(locale), { hour: '2-digit', minute: '2-digit' })
    return (ms: number) => format.format(new Date(ms))
  }, [locale])
}

function rosterItemOf(t: TFn, row: ExtensionRowFacts): RosterItem {
  const face = extensionFaceOf(row)
  const off = row.enabled === false && !face.ownsSwitch
  const broken = row.condition.kind === 'ok' ? null : row.condition.kind
  const tone = CONDITION_TONES[row.condition.kind]
  return {
    id: row.id,
    name: extensionDisplayName(t, row),
    off,
    status: broken ? t(CONDITION_BRIEF[broken]) : off ? t('extensions.off') : face.status?.(row, t),
    ...(tone ? { tone } : {}),
    data: { 'data-testid': 'extension-row', 'data-extension-id': row.id, 'data-extension-condition': row.condition.kind },
  }
}

function Extensions({ backend, external }: { backend: ExtensionsBackend; external: NextExternalBackend }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const rowsQuery = backend.rows(spaceId)
  const { data, phase, error, inflight } = useQuery(rowsQuery)
  const outside = useQuery(external.listing).data
  const setView = useSettingsNav((st) => st.setView)
  const linked = useExtensionLink((st) => st.extension)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  useEffect(() => {
    void rowsQuery.ensure()
    void external.listing.ensure()
  }, [rowsQuery, external])
  useEffect(() => {
    if (linked === null) return
    const id = takeExtensionLink()
    if (id === null) return
    setSelectedId(id)
    setView('detail')
  }, [linked, setView])

  const cards = outside?.extensions ?? []
  const isOutside = (row: ExtensionRowFacts) => cards.some((card) => card.id === row.id)
  const listed = (data ?? []).filter((row) => !isOutside(row) && (worthListing(row) || row.id === selectedId))
  const sections = EXTENSION_GROUPS.map((group) => ({
    id: group.id,
    label: t(group.labelKey),
    items: [
      ...listed.filter((row) => extensionFaceOf(row).group === group.id).map((row) => rosterItemOf(t, row)),
      ...(group.id === 'installed' ? cards.map((card) => externalItemOf(t, card)) : []),
    ],
  })).filter((section) => section.items.length > 0)
  const ids = sections.flatMap((section) => section.items.map((item) => item.id))
  const currentId = ids.find((id) => id === selectedId) ?? ids[0] ?? null
  const current = listed.find((row) => row.id === currentId)
  const currentCard = cards.find((card) => card.id === currentId)

  return (
    <Roster
      testId="extensions-list"
      title={t('settings.pageExtensions')}
      sections={sections}
      selectedId={currentId}
      onSelect={setSelectedId}
      empty={
        <>
          {phase === 'initial' && !error ? <p className={s.blank} role="status">{t('extensions.loading')}</p> : null}
          {error ? <LoadFailed title={t('extensions.loadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void rowsQuery.refetch()} /> : null}
          {data && ids.length === 0 ? <p className={s.blank}>{t('extensions.empty')}</p> : null}
        </>
      }
    >
      {current ? <ExtensionDetail backend={backend} row={current} spaceId={spaceId} /> : null}
      {currentCard ? <ExternalDetail external={external} extensions={backend} card={currentCard} row={data?.find((row) => row.id === currentCard.id)} switchedOff={outside?.switchedOff ?? false} /> : null}
    </Roster>
  )
}

function ExtensionDetail({ backend, row, spaceId }: { backend: ExtensionsBackend; row: ExtensionRowFacts; spaceId: string }) {
  const t = useT()
  const timeOf = useTimeOf()
  const toggling = useAsyncPending(backend.setEnabled, row.id)
  const face = extensionFaceOf(row)
  const name = extensionDisplayName(t, row)
  const help = [extensionSummary(t, row.id), row.settings?.scope === 'space' ? t('extensions.scopeSpace') : undefined].filter(Boolean).join(' ')
  const replaced = row.condition.kind === 'replaced'
  const reason = row.condition.kind === 'ok' ? null : row.condition.reason
  return (
    <div className={s.stack} data-testid="extension-detail" data-extension-id={row.id}>
      <DetailHead title={name} {...(help ? { help } : {})}>
        {row.enabled !== null && !face.ownsSwitch && !replaced ? (
          <Switch
            label={t('extensions.toggleOf', { name })}
            checked={row.enabled}
            disabled={toggling}
            onChange={(enabled) =>
              void backend.setEnabled.run({ id: row.id, enabled, viewSpaceId: spaceId, ...(row.settings?.scope === 'space' ? { spaceId } : {}) })
            }
          />
        ) : null}
      </DetailHead>
      {row.condition.kind === 'ok' ? null : (
        <RowGroup>
          <Row
            data-testid="extension-condition"
            label={conditionText(t, row.condition, timeOf, Date.now())}
            note={reason ? t('extensions.lastReason', { reason }) : null}
          >
            {row.condition.kind === 'stopped' ? (
              <AsyncButton
                action={backend.reenable}
                pendingKey={row.id}
                pendingLabel={t('extensions.reenabling')}
                data-testid="extension-reenable"
                onClick={() => void backend.reenable.run(row.id)}
              >
                {t('extensions.reenable')}
              </AsyncButton>
            ) : null}
          </Row>
        </RowGroup>
      )}
      {replaced ? null : face.render ? face.render(row) : row.settings ? <ExtensionSectionForm backend={backend} id={row.id} /> : <NothingToSet />}
    </div>
  )
}
