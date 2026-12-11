import { useEffect } from 'react'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { useQuery } from '../../data/kernel'
import {
  setAccentMutation,
  setDarkThemeMutation,
  setLightThemeMutation,
  setThemeModeMutation,
  startThemeSettingsSource,
  themeSettingsQuery,
} from '../../data/theme-settings-source'
import { themesFor, type ThemeMode, type ThemeSettingsView } from '../../data/theme-settings-model'
import { useAppliedColorMode } from '../../theme/use-applied-color-mode'
import type { SelectOption } from '../../ui/Select'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import s from './Settings.module.css'

const MODE_OPTIONS: Array<{ value: ThemeMode; labelKey: MessageKey }> = [
  { value: 'system', labelKey: 'settings.themeModeSystem' },
  { value: 'light', labelKey: 'settings.themeModeLight' },
  { value: 'dark', labelKey: 'settings.themeModeDark' },
]

const ACCENT_LABELS: Readonly<Record<string, MessageKey>> = {
  blue: 'settings.themeAccentBlue',
  purple: 'settings.themeAccentPurple',
  green: 'settings.themeAccentGreen',
  orange: 'settings.themeAccentOrange',
  pink: 'settings.themeAccentPink',
  cyan: 'settings.themeAccentCyan',
  red: 'settings.themeAccentRed',
}

function accentOptions(view: ThemeSettingsView, mode: 'light' | 'dark', t: ReturnType<typeof useT>): SelectOption[] {
  const themeId = mode === 'dark' ? view.darkThemeId : view.lightThemeId
  const own = view.themes.find((row) => row.id === themeId)?.previewColors?.accent
  return [
    { value: 'theme', label: t('settings.themeAccentTheme'), ...(own ? { swatch: own } : {}) },
    ...(view.accent?.swatches ?? []).map((swatch) => ({
      value: swatch.id,
      label: ACCENT_LABELS[swatch.id] ? t(ACCENT_LABELS[swatch.id]!) : swatch.id,
      swatch: swatch[mode],
    })),
  ]
}

export function ThemeSettings() {
  const t = useT()
  const { data, error } = useQuery(themeSettingsQuery)
  const appliedMode = useAppliedColorMode()

  useEffect(() => {
    void themeSettingsQuery.ensure()
    void startThemeSettingsSource()
  }, [])

  const themes = data?.themes ?? []
  const lightOptions = themesFor(themes, 'light', data?.lightThemeId)
  const darkOptions = themesFor(themes, 'dark', data?.darkThemeId)

  return (
    <>
      <div className={s.settingRow} data-testid="theme-mode-row">
        <div>
          <div className={s.settingRowLabel}>{t('settings.themeMode')}</div>
          <div className={s.settingRowHint}>{t('settings.themeModeHint')}</div>
        </div>
        <Segmented
          options={MODE_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          value={data?.mode ?? 'system'}
          disabled={!data}
          onChange={(next) => void setThemeModeMutation.run(next)}
          label={t('settings.themeMode')}
        />
      </div>

      <div className={s.settingRow} data-testid="theme-light-row">
        <div className={s.settingRowLabel}>{t('settings.themeLight')}</div>
        <Select
          size="sm"
          label={t('settings.themeLight')}
          value={data?.lightThemeId ?? ''}
          disabled={!data}
          options={lightOptions.map((row) => ({ value: row.id, label: row.name }))}
          onChange={(next) => void setLightThemeMutation.run(next)}
        />
      </div>

      <div className={s.settingRow} data-testid="theme-dark-row">
        <div className={s.settingRowLabel}>{t('settings.themeDark')}</div>
        <Select
          size="sm"
          label={t('settings.themeDark')}
          value={data?.darkThemeId ?? ''}
          disabled={!data}
          options={darkOptions.map((row) => ({ value: row.id, label: row.name }))}
          onChange={(next) => void setDarkThemeMutation.run(next)}
        />
      </div>

      {data?.accent ? (
        <div className={s.settingRow} data-testid="theme-accent-row">
          <div className={s.settingRowLabel}>{t('settings.themeAccent')}</div>
          <Select
            size="sm"
            label={t('settings.themeAccent')}
            value={data.accent.value}
            options={accentOptions(data, appliedMode, t)}
            onChange={(next) => void setAccentMutation.run(next)}
          />
        </div>
      ) : null}

      
      {error ? (
        <div className={s.settingRowNote}>{`${t('settings.themeLoadFailed')} · ${error}`}</div>
      ) : null}
    </>
  )
}
