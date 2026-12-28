import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useRoving } from '../../ui/a11y/roving'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Monitor, Moon, Palette, Sun, SunMoon, type LucideIcon } from '../../components/icons'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Segmented } from '../../ui/Segmented'
import { Tooltip } from '../../ui/Tooltip'
import { useQuery } from '../../data/kernel'
import {
  setAccentMutation,
  setDarkThemeMutation,
  setLightThemeMutation,
  setThemeModeMutation,
  startThemeSettingsSource,
  themeSettingsQuery,
} from '../../data/theme-settings-source'
import { themesFor, type ThemeMode, type ThemeRow, type ThemeSettingsView } from '../../data/theme-settings-model'
import { useAppliedColorMode } from '../../theme/use-applied-color-mode'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { SettingsBlock } from './SettingsPage'
import s from './AppearancePage.module.css'

const MODE_OPTIONS: Array<{ value: ThemeMode; labelKey: MessageKey; icon: LucideIcon }> = [
  { value: 'system', labelKey: 'settings.themeModeSystem', icon: Monitor },
  { value: 'light', labelKey: 'settings.themeModeLight', icon: Sun },
  { value: 'dark', labelKey: 'settings.themeModeDark', icon: Moon },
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

const FEW = 5
const FEW_NARROW = 4

export function ThemeSettings() {
  const t = useT()
  const { data, error } = useQuery(themeSettingsQuery)

  useEffect(() => {
    void themeSettingsQuery.ensure()
    void startThemeSettingsSource()
  }, [])

  const mode = data?.mode ?? 'system'

  return (
    <>
      <SettingsBlock>
        <RowGroup>
          <Row
            icon={SunMoon}
            label={t('settings.themeMode')}
            note={error ? `${t('settings.themeLoadFailed')} · ${error}` : null}
            noteTone="danger"
            wrap
            data-testid="theme-mode-row"
          >
            <Segmented
              options={MODE_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey), icon: o.icon }))}
              value={mode}
              disabled={!data}
              onChange={(next) => void setThemeModeMutation.run(next)}
              label={t('settings.themeMode')}
            />
          </Row>
          {data?.accent ? <AccentRow accent={data.accent} /> : null}
        </RowGroup>
      </SettingsBlock>
      {data && mode !== 'dark' ? (
        <ThemePicker
          title={t('settings.themeLight')}
          mode="light"
          themes={themesFor(data.themes, 'light', data.lightThemeId)}
          current={data.lightThemeId}
          onPick={(id) => void setLightThemeMutation.run(id)}
          testId="theme-light-row"
        />
      ) : null}
      {data && mode !== 'light' ? (
        <ThemePicker
          title={t('settings.themeDark')}
          mode="dark"
          themes={themesFor(data.themes, 'dark', data.darkThemeId)}
          current={data.darkThemeId}
          onPick={(id) => void setDarkThemeMutation.run(id)}
          testId="theme-dark-row"
        />
      ) : null}
    </>
  )
}

function AccentRow({ accent }: { accent: NonNullable<ThemeSettingsView['accent']> }) {
  const t = useT()
  const mode = useAppliedColorMode()
  const ref = useRef<HTMLDivElement>(null)
  useRoving(ref, { axis: 'horizontal' })
  const colors = accent.swatches.map((swatch) => swatch[mode])
  const dots = [
    { id: 'theme', name: t('settings.themeAccentTheme'), paint: `conic-gradient(${[...colors, colors[0]].join(',')})` },
    ...accent.swatches.map((swatch) => ({
      id: swatch.id,
      name: ACCENT_LABELS[swatch.id] ? t(ACCENT_LABELS[swatch.id]!) : swatch.id,
      paint: swatch[mode],
    })),
  ]
  return (
    <Row icon={Palette} label={t('settings.themeAccent')} wrap data-testid="theme-accent-row">
      <div ref={ref} className={s.accents} role="radiogroup" aria-label={t('settings.themeAccent')}>
        {dots.map((dot) => (
          <Tooltip key={dot.id} content={dot.name}>
            <ButtonBase
              className={s.accent}
              role="radio"
              aria-checked={accent.value === dot.id}
              aria-label={dot.name}
              data-roving-item=""
              data-accent={dot.id}
              style={{ '--dot': dot.paint } as CSSProperties}
              onClick={() => void setAccentMutation.run(dot.id)}
            />
          </Tooltip>
        ))}
      </div>
    </Row>
  )
}

function fewThemes(themes: readonly ThemeRow[], pinned: string): readonly ThemeRow[] {
  if (themes.findIndex((row) => row.id === pinned) < FEW_NARROW) return themes.slice(0, FEW)
  const others = themes.filter((row) => row.id !== pinned)
  return [...others.slice(0, FEW_NARROW - 1), themes.find((row) => row.id === pinned)!, ...others.slice(FEW_NARROW - 1, FEW - 1)]
}

function ThemePicker({
  title,
  mode,
  themes,
  current,
  onPick,
  testId,
}: {
  title: string
  mode: 'light' | 'dark'
  themes: readonly ThemeRow[]
  current: string
  onPick: (id: string) => void
  testId: string
}) {
  const t = useT()
  const [all, setAll] = useState(false)
  const [pinned, setPinned] = useState(current)
  const ref = useRef<HTMLDivElement>(null)
  useRoving(ref, { axis: 'both' })
  const few = fewThemes(themes, pinned)
  const shown = all || !few.some((row) => row.id === current) ? themes : few
  const expandable = themes.length > FEW_NARROW
  return (
    <SettingsBlock
      title={title}
      testId={testId}
      actions={
        expandable ? (
          <Button
            variant="ghost"
            aria-expanded={all}
            onClick={() => {
              setPinned(current)
              setAll(!all)
            }}
          >
            {t(all ? 'settings.showLess' : 'settings.showAll')}
          </Button>
        ) : null
      }
    >
      <RowGroup>
        <div ref={ref} className={s.themes} role="radiogroup" aria-label={title} data-few={shown === few ? '' : undefined}>
          {shown.map((row) => (
            <ThemeTile key={row.id} row={row} mode={mode} current={row.id === current} onPick={() => onPick(row.id)} />
          ))}
        </div>
      </RowGroup>
    </SettingsBlock>
  )
}

function ThemeTile({ row, mode, current, onPick }: { row: ThemeRow; mode: 'light' | 'dark'; current: boolean; onPick: () => void }) {
  const colors = (mode === 'light' ? row.lightPreviewColors : undefined) ?? row.previewColors
  const paint = colors
    ? ({ '--tile-bg': colors.bg, '--tile-side': colors.sidebar, '--tile-text': colors.text, '--tile-accent': colors.accent } as CSSProperties)
    : undefined
  return (
    <ButtonBase className={s.theme} role="radio" aria-checked={current} data-roving-item="" data-theme-id={row.id} onClick={onPick}>
      <span className={s.picture} style={paint} aria-hidden="true">
        <span className={s.pictureSide} />
        <span className={s.pictureMain}>
          <span className={s.pictureLine} />
          <span className={s.pictureLine} />
          <span className={s.pictureAccent} />
        </span>
      </span>
      <Tooltip content={row.name}>
        <span className={s.themeName}>{row.name}</span>
      </Tooltip>
    </ButtonBase>
  )
}
