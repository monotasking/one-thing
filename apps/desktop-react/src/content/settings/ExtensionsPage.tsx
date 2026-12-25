import { useEffect, useMemo, useState } from 'react'
import { extensionDisplayName } from '../../data/extension-name'
import { settingKey, ENABLED_SETTING_KEY, type ExtensionCondition, type ExtensionRowFacts, type ExtensionsBackend } from '../../data/extensions-backend'
import { extensionsBackend } from '../../data/extensions-source'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { resolveLang, useT, type TFn } from '../../i18n'
import { useStageStore } from '../../stage/store'
import { AsyncButton } from '../../ui/AsyncButton'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Switch } from '../../ui/Switch'
import { useCurrentSpaceId } from '../../workspace/current'
import { takeExtensionLink, useExtensionLink } from './extension-link'
import { EXTENSION_GROUPS, extensionFaceOf } from './extension-panels'
import { useExtensionSection } from './extension-section'
import { extensionSummary, fieldWordsOf } from './extension-words'
import { LoadFailed } from './LoadFailed'
import { DetailHead, Roster, type RosterItem, type RosterTone } from './Roster'
import { SettingsSchemaForm } from './SettingsSchemaForm'
import { settingsFieldsOf } from './settings-schema-fields'
import { useSettingsNav } from './store'
import s from './SettingsLayout.module.css'

export function ExtensionsPage() {
  const backend = extensionsBackend()
  return backend ? <Extensions backend={backend} /> : null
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
    case 'unavailable': return t('extensions.unavailable')
    case 'notRunning': return t('extensions.notRunning')
  }
}

const CONDITION_TONES: Record<ExtensionCondition['kind'], RosterTone | undefined> = {
  ok: undefined,
  paused: 'warn',
  stopped: 'danger',
  unavailable: undefined,
  notRunning: undefined,
}

const CONDITION_BRIEF = {
  paused: 'extensions.briefPaused',
  stopped: 'extensions.briefStopped',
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

function Extensions({ backend }: { backend: ExtensionsBackend }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const rowsQuery = backend.rows(spaceId)
  const { data, phase, error, inflight } = useQuery(rowsQuery)
  const setView = useSettingsNav((st) => st.setView)
  const linked = useExtensionLink((st) => st.extension)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  useEffect(() => {
    void rowsQuery.ensure()
  }, [rowsQuery])
  useEffect(() => {
    if (linked === null) return
    const id = takeExtensionLink()
    if (id === null) return
    setSelectedId(id)
    setView('detail')
  }, [linked, setView])

  const listed = (data ?? []).filter((row) => worthListing(row) || row.id === selectedId)
  const sections = EXTENSION_GROUPS.map((group) => ({
    id: group.id,
    label: t(group.labelKey),
    rows: listed.filter((row) => extensionFaceOf(row).group === group.id),
  })).filter((section) => section.rows.length > 0)
  const current = listed.find((row) => row.id === selectedId) ?? sections[0]?.rows[0] ?? null

  return (
    <Roster
      testId="extensions-list"
      title={t('settings.pageExtensions')}
      sections={sections.map(({ rows, ...section }) => ({ ...section, items: rows.map((row) => rosterItemOf(t, row)) }))}
      selectedId={current?.id ?? null}
      onSelect={setSelectedId}
      empty={
        <>
          {phase === 'initial' && !error ? <p className={s.blank} role="status">{t('extensions.loading')}</p> : null}
          {error ? <LoadFailed title={t('extensions.loadFailed')} error={error} retryLabel={t('extensions.retry')} busy={inflight} onRetry={() => void rowsQuery.refetch()} /> : null}
          {data && listed.length === 0 ? <p className={s.blank}>{t('extensions.empty')}</p> : null}
        </>
      }
    >
      {current ? <ExtensionDetail backend={backend} row={current} spaceId={spaceId} /> : null}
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
  const reason = row.condition.kind === 'ok' ? null : row.condition.reason
  return (
    <div className={s.stack} data-testid="extension-detail" data-extension-id={row.id}>
      <DetailHead title={name} {...(help ? { help } : {})}>
        {row.enabled !== null && !face.ownsSwitch ? (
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
      {face.render ? face.render(row) : row.settings ? <SectionForm backend={backend} id={row.id} /> : <NothingToSet />}
    </div>
  )
}

function NothingToSet() {
  const t = useT()
  return <p className={s.quiet}>{t('extensions.nothingToSet')}</p>
}

function SectionForm({ backend, id }: { backend: ExtensionsBackend; id: string }) {
  const t = useT()
  const { data, error, commit } = useExtensionSection(backend, id)
  const fields = useMemo(() => (data ? settingsFieldsOf(data.schema, fieldWordsOf(t, id), [ENABLED_SETTING_KEY]) : []), [data, t, id])
  if (!data) return error ? <p className={`${s.quiet} ${s.danger}`} role="alert">{`${t('extensions.settingsLoadFailed')} · ${error}`}</p> : null
  if (fields.length === 0) return <NothingToSet />
  return <SettingsSchemaForm fields={fields} value={data.value} source={backend.patchSetting} pendingKeyOf={(key) => settingKey(id, key)} commit={commit} />
}
