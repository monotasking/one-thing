import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert } from '../../components/icons'
import { useAsyncPending, useQuery } from '../../data/kernel'
import {
  settingKey,
  ENABLED_SETTING_KEY,
  type ExtensionCondition,
  type ExtensionRowFacts,
  type ExtensionsBackend,
} from '../../data/extensions-backend'
import { extensionsBackend } from '../../data/extensions-source'
import { focusElement } from '../../focus/target'
import { isMessageKey, resolveLang, useT, type TFn } from '../../i18n'
import { extensionDisplayName } from '../../data/extension-name'
import { useStageStore } from '../../stage/store'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { StatusDot, type StatusDotTone } from '../../ui/StatusDot'
import { HelpTip } from '../../ui/HelpTip'
import { Empty, EmptyHeader, EmptyTitle } from '../../ui/Empty'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/Item'
import { Switch } from '../../ui/Switch'
import { useCurrentSpaceId } from '../../workspace/current'
import { extensionPanelOf } from './extension-panels'
import { takeExtensionLink, useExtensionLink } from './extension-link'
import { Section } from './Section'
import { SettingsSchemaForm } from './SettingsSchemaForm'
import { settingsFieldsOf, type SchemaProperty, type SettingsFieldWords } from './settings-schema-fields'
import shared from './Settings.module.css'
import s from './ExtensionsPage.module.css'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../../ui/Alert'

export function ExtensionsPage() {
  const backend = extensionsBackend()
  const [openId, setOpenId] = useState<string | null>(null)
  const cameFrom = useRef<string | null>(null)
  const back = useCallback(() => setOpenId(null), [])
  const open = useCallback((id: string) => {
    cameFrom.current = id
    setOpenId(id)
  }, [])
  const linked = useExtensionLink((st) => st.extension)
  useEffect(() => {
    if (linked === null) return
    const id = takeExtensionLink()
    if (id !== null) open(id)
  }, [linked, open])
  if (!backend) return null
  return openId ? (
    <ExtensionDetail backend={backend} id={openId} onBack={back} />
  ) : (
    <ExtensionList backend={backend} onOpen={open} focusId={cameFrom.current} />
  )
}


function summaryOf(t: TFn, id: string): string | undefined {
  const key = `extension.${id}.summary`
  return isMessageKey(key) ? t(key) : undefined
}

function fieldWordsOf(t: TFn, sectionId: string) {
  return (key: string, prop: SchemaProperty): SettingsFieldWords => {
    const base = `extensionSetting.${sectionId}.${key}`
    const option = (value: string) => {
      const optionKey = `${base}.${value}`
      return isMessageKey(optionKey) ? t(optionKey) : undefined
    }
    if (isMessageKey(base)) {
      const helpKey = `${base}.help`
      return { label: t(base), ...(isMessageKey(helpKey) ? { help: t(helpKey) } : {}), option }
    }
    if (typeof prop.title === 'string' && prop.title.trim()) {
      return { label: prop.title, ...(typeof prop.description === 'string' ? { help: prop.description } : {}), option }
    }
    return {}
  }
}


interface ConditionWords {
  readonly text: string
  readonly tone: StatusDotTone
}

function conditionWords(t: TFn, condition: ExtensionCondition, timeOf: (ms: number) => string, now: number): ConditionWords | null {
  switch (condition.kind) {
    case 'ok':
      return null
    case 'paused':
      return {
        tone: 'warn',
        text: condition.until !== null && condition.until > now ? t('extensions.pausedUntil', { time: timeOf(condition.until) }) : t('extensions.pausedRetrying'),
      }
    case 'stopped':
      return { tone: 'bad', text: t('extensions.stopped') }
    case 'unavailable':
      return { tone: 'off', text: t('extensions.unavailable') }
    case 'notRunning':
      return { tone: 'off', text: t('extensions.notRunning') }
  }
}

function useTimeOf(): (ms: number) => string {
  const locale = useStageStore((st) => st.locale)
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(resolveLang(locale), { hour: '2-digit', minute: '2-digit' })
    return (ms: number) => format.format(new Date(ms))
  }, [locale])
}


function ExtensionList({ backend, onOpen, focusId }: { backend: ExtensionsBackend; onOpen: (id: string) => void; focusId: string | null }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const rowsQuery = backend.rows(spaceId)
  const { data, phase, error, inflight } = useQuery(rowsQuery)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  useEffect(() => {
    void rowsQuery.ensure()
  }, [rowsQuery])
  const refocused = useRef(false)
  useEffect(() => {
    if (refocused.current || !focusId || !data) return
    refocused.current = true
    focusElement(buttons.current.get(focusId))
  }, [data, focusId])

  const rows = data ?? []
  return (
    <Section titleKey="settings.pageExtensions">
      {phase === 'initial' && !error ? (
        <div className={s.feedback} role="status">{t('extensions.loading')}</div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{t('extensions.loadFailed')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          <AlertAction>
            <Button size="xs" disabled={inflight} onClick={() => void rowsQuery.refetch()}>{t('extensions.retry')}</Button>
          </AlertAction>
        </Alert>
      ) : null}
      {data && rows.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyTitle>{t('extensions.empty')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : null}
      {rows.length > 0 ? (
        <ItemGroup data-testid="extensions-list">
          {rows.map((row) => (
            <ExtensionRow
              key={row.id}
              backend={backend}
              row={row}
              spaceId={spaceId}
              onOpen={() => onOpen(row.id)}
              buttonRef={(node) => {
                if (node) buttons.current.set(row.id, node)
                else buttons.current.delete(row.id)
              }}
            />
          ))}
        </ItemGroup>
      ) : null}
    </Section>
  )
}

function ExtensionRow({
  backend,
  row,
  spaceId,
  onOpen,
  buttonRef,
}: {
  backend: ExtensionsBackend
  row: ExtensionRowFacts
  spaceId: string
  onOpen: () => void
  buttonRef: (node: HTMLButtonElement | null) => void
}) {
  const t = useT()
  const timeOf = useTimeOf()
  const name = extensionDisplayName(t, row)
  const summary = summaryOf(t, row.id)
  const condition = conditionWords(t, row.condition, timeOf, Date.now())
  return (
    <Item
      variant="outline"
      size="sm"
      data-testid="extension-row"
      data-extension-id={row.id}
      data-extension-condition={row.condition.kind}
      onClick={onOpen}
      label={t('extensions.openOf', { name })}
      buttonRef={buttonRef}
      buttonTestId="extension-open"
    >
      <ItemContent>
        <ItemTitle>
          {name}
          {summary ? <HelpTip content={summary} /> : null}
        </ItemTitle>
        {condition ? (
          <ItemDescription>
            <span className={s.condition}>
              <StatusDot tone={condition.tone} size="sm" />
              <span className={s.conditionText}>{condition.text}</span>
            </span>
          </ItemDescription>
        ) : null}
      </ItemContent>
      <ItemActions>
        <RowControls backend={backend} row={row} name={name} spaceId={spaceId} />
        <ChevronRight className={s.chevron} strokeWidth={1.75} aria-hidden="true" />
      </ItemActions>
    </Item>
  )
}

function RowControls({ backend, row, name, spaceId }: { backend: ExtensionsBackend; row: ExtensionRowFacts; name: string; spaceId: string }) {
  const t = useT()
  const toggling = useAsyncPending(backend.setEnabled, row.id)
  const enabled = extensionPanelOf(row.id) ? null : row.enabled
  if (row.condition.kind !== 'stopped' && enabled === null) return null
  return (
    <div className={s.controls}>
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
      {enabled !== null ? (
        <Switch
          label={t('extensions.toggleOf', { name })}
          checked={enabled}
          disabled={toggling}
          onChange={(enabled) =>
            void backend.setEnabled.run({
              id: row.id,
              enabled,
              viewSpaceId: spaceId,
              ...(row.settings?.scope === 'space' ? { spaceId } : {}),
            })
          }
        />
      ) : null}
    </div>
  )
}


function ExtensionDetail({ backend, id, onBack }: { backend: ExtensionsBackend; id: string; onBack: () => void }) {
  const t = useT()
  const timeOf = useTimeOf()
  const spaceId = useCurrentSpaceId()
  const rowsQuery = backend.rows(spaceId)
  const { data: rows } = useQuery(rowsQuery)
  const row = rows?.find((one) => one.id === id)
  const backRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    void rowsQuery.ensure()
  }, [rowsQuery])
  useEffect(() => {
    focusElement(backRef.current)
  }, [])
  useEffect(() => {
    if (rows && !row) onBack()
  }, [rows, row, onBack])

  if (!row) return null
  const name = extensionDisplayName(t, row)
  const summary = summaryOf(t, row.id)
  const condition = conditionWords(t, row.condition, timeOf, Date.now())
  const reason = row.condition.kind === 'ok' ? null : row.condition.reason
  const tier = row.tier === 'user' ? t('extensions.tierUser') : row.tier === 'dev' ? t('extensions.tierDev') : null
  const switchable = !extensionPanelOf(row.id) && row.enabled !== null
  const scopeHelp = !extensionPanelOf(row.id) && row.settings ? t(row.settings.scope === 'space' ? 'extensions.scopeSpace' : 'extensions.scopeGlobal') : undefined

  return (
    <div className={s.detail} data-testid="extension-detail" data-extension-id={row.id}>
      <div>
        <Button variant="ghost" ref={backRef} onClick={onBack} data-testid="extension-back">
          <ChevronLeft className={s.backIcon} strokeWidth={1.75} aria-hidden="true" />
          {t('settings.pageExtensions')}
        </Button>
      </div>
      <Section title={name} {...(summary ? { help: summary } : {})}>
        {switchable || tier || row.condition.kind === 'stopped' ? (
          <div className={shared.settingRow}>
            <div className={s.words}>
              {switchable ? <div className={shared.settingRowLabel}>{t('extensions.enable')}</div> : null}
              {tier ? <div className={shared.settingRowHint}>{tier}</div> : null}
            </div>
            <RowControls backend={backend} row={row} name={name} spaceId={spaceId} />
          </div>
        ) : null}
        {condition ? (
          <div className={s.feedback} role="status" data-testid="extension-condition">
            <StatusDot tone={condition.tone} size="sm" />
            <span>{reason ? `${condition.text} · ${t('extensions.lastReason', { reason })}` : condition.text}</span>
          </div>
        ) : null}
      </Section>
      <Section titleKey="extensions.settingsTitle" {...(scopeHelp ? { help: scopeHelp } : {})}>
        <ExtensionSettings backend={backend} row={row} spaceId={spaceId} />
      </Section>
    </div>
  )
}

function ExtensionSettings({ backend, row, spaceId }: { backend: ExtensionsBackend; row: ExtensionRowFacts; spaceId: string }) {
  const t = useT()
  const panel = extensionPanelOf(row.id)
  if (panel) return <>{panel.render()}</>
  if (!row.settings) return <div className={shared.sectionNote}>{t('extensions.nothingToSet')}</div>
  return <SectionForm backend={backend} row={row} spaceId={spaceId} scope={row.settings.scope} />
}

function SectionForm({
  backend,
  row,
  spaceId,
  scope,
}: {
  backend: ExtensionsBackend
  row: ExtensionRowFacts
  spaceId: string
  scope: 'global' | 'space'
}) {
  const t = useT()
  const query = backend.section(row.id, spaceId)
  const { data, error } = useQuery(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  const words = useMemo(() => fieldWordsOf(t, row.id), [t, row.id])
  const fields = useMemo(() => (data ? settingsFieldsOf(data.schema, words, [ENABLED_SETTING_KEY]) : []), [data, words])

  const commit = useCallback(
    async (key: string, value: unknown): Promise<string | undefined> => {
      const done = await backend.patchSetting.run({ id: row.id, key, value, viewSpaceId: spaceId, ...(scope === 'space' ? { spaceId } : {}) })
      return done === undefined ? backend.patchSetting.get().error : undefined
    },
    [backend, row.id, scope, spaceId],
  )

  if (error && !data) return <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{t('extensions.settingsLoadFailed')}</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>
  if (!data) return null
  if (fields.length === 0) return <div className={shared.sectionNote}>{t('extensions.nothingToSet')}</div>
  return <SettingsSchemaForm fields={fields} value={data.value} source={backend.patchSetting} pendingKeyOf={(key) => settingKey(row.id, key)} commit={commit} />
}
