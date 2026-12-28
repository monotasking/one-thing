import { useEffect, useState } from 'react'
import { IconButton } from '../../ui/IconButton'
import { useAsyncPending } from '../../data/kernel'
import { Activity, Languages, Power, RotateCw } from '../../components/icons'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Segmented } from '../../ui/Segmented'
import { Switch } from '../../ui/Switch'
import { useMutation, useQuery } from '../../data/kernel'
import {
  BACKEND_UPTIME_TICK_MS,
  backendKeepRunningQuery,
  backendStateText,
  canRestartBackend,
  restartBackendMutation,
  saveKeepRunningMutation,
  useBackendHostState,
} from '../../data/backend-host-source'
import { LEGACY_RPC, useBackendHas } from '../../platform/backend-capabilities'
import { canSeeBackendProcess } from '../../platform/host'
import { useStageStore } from '../../stage/store'
import { useT } from '../../i18n'
import type { Locale, MessageKey } from '../../i18n'
import { CredentialsSettings } from './CredentialsSettings'
import { NetworkSettings } from './NetworkSettings'
import { SettingsBlock, SettingsPage } from './SettingsPage'

const LOCALE_OPTIONS: Array<{ value: Locale; labelKey: MessageKey }> = [
  { value: 'system', labelKey: 'settings.localeSystem' },
  { value: 'zh', labelKey: 'settings.localeZh' },
  { value: 'en', labelKey: 'settings.localeEn' },
]

export function GeneralPage() {
  const t = useT()
  const has = useBackendHas()
  const locale = useStageStore((st) => st.locale)
  const setLocale = useStageStore((st) => st.setLocale)

  return (
    <SettingsPage titleKey="settings.sectionGeneral">
      <SettingsBlock>
        <RowGroup>
          <Row icon={Languages} label={t('settings.language')} wrap>
            <Segmented
              options={LOCALE_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
              value={locale}
              onChange={setLocale}
              label={t('settings.language')}
            />
          </Row>
        </RowGroup>
      </SettingsBlock>
      {canSeeBackendProcess() ? (
        <SettingsBlock title={t('settings.sectionBackground')}>
          <BackendRows />
        </SettingsBlock>
      ) : null}
      {has('proxy') ? (
        <SettingsBlock title={t('settings.sectionNetwork')}>
          <NetworkSettings />
        </SettingsBlock>
      ) : null}
      {has('credentials') ? (
        <SettingsBlock title={t('settings.sectionKeyBackup')}>
          <CredentialsSettings />
        </SettingsBlock>
      ) : null}
    </SettingsPage>
  )
}

function BackendRows() {
  const t = useT()
  const canKeepRunning = useBackendHas()(LEGACY_RPC)
  const state = useBackendHostState()
  const keepRunning = useQuery(backendKeepRunningQuery)
  const saving = useMutation(saveKeepRunningMutation)
  const restarting = useAsyncPending(restartBackendMutation)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => { if (canKeepRunning) void backendKeepRunningQuery.ensure() }, [canKeepRunning])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), BACKEND_UPTIME_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const text = backendStateText(state, now)
  const keepRunningProblem = saving.error
    ? t('backend.keepRunningSaveFailed')
    : keepRunning.error && keepRunning.data === undefined ? t('backend.keepRunningLoadFailed') : null

  return (
    <RowGroup>
      {canKeepRunning ? <Row
        icon={Power}
        label={t('backend.keepRunning')}
        help={t('backend.keepRunningHelp')}
        note={keepRunningProblem}
        noteTone="danger"
        data-testid="backend-keep-running"
      >
        <Switch
          label={t('backend.keepRunning')}
          checked={keepRunning.data ?? false}
          disabled={keepRunning.data === undefined || saving.pending}
          onChange={(on) => { void saveKeepRunningMutation.run(on) }}
        />
      </Row> : null}
      {text ? (
        <Row
          icon={Activity}
          label={t('backend.service')}
          note={state?.ownedByDesktop === false ? t('backend.notOwnedHint') : null}
          data-testid="backend-status"
        >
          <span>{text}</span>
          <IconButton icon={RotateCw} label={t(restarting ? 'backend.restarting' : 'backend.restartShort')} turning={restarting} disabled={restarting || !canRestartBackend(state)} onClick={() => { void restartBackendMutation.run() }} />
        </Row>
      ) : null}
    </RowGroup>
  )
}
