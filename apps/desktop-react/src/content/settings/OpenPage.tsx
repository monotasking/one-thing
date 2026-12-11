import { Section } from './Section'
import { Segmented } from '../../ui/Segmented'
import { useStageStore } from '../../stage/store'
import {
  SESSION_OPEN_MODE_LABELS,
  SESSION_OPEN_MODES,
  useSessionOpenMode,
} from '../../data/session-open-mode'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import type { ResolvedOpen } from '../../stage/types'
import s from './Settings.module.css'

const OPEN_OPTIONS: Array<{ value: ResolvedOpen; labelKey: MessageKey }> = [
  { value: 'float', labelKey: 'dock.openFloat' },
  { value: 'pinned', labelKey: 'dock.openPinned' },
]

const SESSION_OPEN_OPTIONS = SESSION_OPEN_MODES.map((value) => ({
  value,
  labelKey: SESSION_OPEN_MODE_LABELS[value],
}))

export function OpenPage() {
  const t = useT()
  const defaultOpen = useStageStore((st) => st.defaultOpen)
  const setDefaultOpen = useStageStore((st) => st.setDefaultOpen)
  const sessionOpenMode = useSessionOpenMode((st) => st.mode)
  const setSessionOpenMode = useSessionOpenMode((st) => st.setMode)

  const opts = <T extends string>(table: Array<{ value: T; labelKey: MessageKey }>) =>
    table.map((o) => ({ value: o.value, label: t(o.labelKey) }))

  return (
    <Section titleKey="dock.openWith">
      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('settings.defaultOpen')}</div>
          <div className={s.settingRowHint}>{t('settings.defaultOpenHint')}</div>
        </div>
        <Segmented
          options={opts(OPEN_OPTIONS)}
          value={defaultOpen}
          onChange={setDefaultOpen}
          label={t('settings.defaultOpen')}
        />
      </div>
      <div className={s.settingRowNote}>{t('settings.defaultOpenNote')}</div>

      
      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('sessions.openMode')}</div>
          <div className={s.settingRowHint}>{t('sessions.openModeHint')}</div>
        </div>
        <Segmented
          options={opts(SESSION_OPEN_OPTIONS)}
          value={sessionOpenMode}
          onChange={setSessionOpenMode}
          label={t('sessions.openMode')}
        />
      </div>
    </Section>
  )
}
