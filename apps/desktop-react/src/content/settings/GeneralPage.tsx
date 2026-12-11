import { useEffect, useState } from 'react'
import { Section } from './Section'
import { Segmented } from '../../ui/Segmented'
import { Switch } from '../../ui/Switch'
import { AsyncButton } from '../../ui/AsyncButton'
import { HelpTip } from '../../ui/HelpTip'
import { useMutation, useQuery } from '../../data/kernel'
import {
  BACKEND_UPTIME_TICK_MS,
  backendKeepRunningQuery,
  backendStatusLine,
  canRestartBackend,
  restartBackendMutation,
  saveKeepRunningMutation,
  useBackendHostState,
} from '../../data/backend-host-source'
import { canSeeBackendProcess } from '../../platform/host'
import { useStageStore } from '../../stage/store'
import { useT } from '../../i18n'
import type { Locale, MessageKey } from '../../i18n'
import s from './Settings.module.css'

const LOCALE_OPTIONS: Array<{ value: Locale; labelKey: MessageKey }> = [
  { value: 'system', labelKey: 'settings.localeSystem' },
  { value: 'zh', labelKey: 'settings.localeZh' },
  { value: 'en', labelKey: 'settings.localeEn' },
]

export function GeneralPage() {
  const t = useT()
  const locale = useStageStore((st) => st.locale)
  const setLocale = useStageStore((st) => st.setLocale)

  return (
    <Section titleKey="settings.sectionGeneral">
      <div className={s.settingRow}>
        <div className={s.settingRowLabel}>{t('settings.language')}</div>
        <Segmented
          options={LOCALE_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          value={locale}
          onChange={setLocale}
          label={t('settings.language')}
        />
      </div>

      <div className={s.settingRow}>
        <div className={s.settingRowLabel}>{t('settings.workdir')}</div>
        <div className={s.stub} />
      </div>

      {canSeeBackendProcess() ? <BackendRows /> : null}
    </Section>
  )
}

function BackendRows() {
  const t = useT()
  const state = useBackendHostState()
  const keepRunning = useQuery(backendKeepRunningQuery)
  const saving = useMutation(saveKeepRunningMutation)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => { void backendKeepRunningQuery.ensure() }, [])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), BACKEND_UPTIME_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const line = backendStatusLine(state, now)
  const notOwned = state?.ownedByDesktop === false
  const keepRunningProblem = saving.error
    ? t('backend.keepRunningSaveFailed')
    : keepRunning.error && keepRunning.data === undefined ? t('backend.keepRunningLoadFailed') : null

  return (
    <>
      <div className={s.settingRow} data-testid="backend-keep-running">
        <div>
          <div className={`${s.settingRowLabel} ${s.withHelp}`}>
            {t('backend.keepRunning')}
            <HelpTip content={t('backend.keepRunningHelp')} />
          </div>
          {keepRunningProblem ? <div className={s.settingRowHint}>{keepRunningProblem}</div> : null}
        </div>
        <Switch
          label={t('backend.keepRunning')}
          checked={keepRunning.data ?? false}
          disabled={keepRunning.data === undefined || saving.pending}
          onChange={(on) => { void saveKeepRunningMutation.run(on) }}
        />
      </div>

      {line ? (
        <div className={s.settingRow} data-testid="backend-status">
          <div>
            <div className={s.settingRowLabel}>{line}</div>
            {notOwned ? <div className={s.settingRowHint}>{t('backend.notOwnedHint')}</div> : null}
          </div>
          <AsyncButton
            action={restartBackendMutation}
            pendingLabel={t('backend.restarting')}
            disabled={!canRestartBackend(state)}
            size="sm"
            onClick={() => { void restartBackendMutation.run() }}
          >
            {t('backend.restart')}
          </AsyncButton>
        </div>
      ) : null}
    </>
  )
}
