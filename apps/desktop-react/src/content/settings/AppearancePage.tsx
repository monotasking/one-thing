import { Section } from './Section'
import { ThemeSettings } from './ThemeSettings'
import { ReadingSample } from './ReadingSample'
import { Button } from '../../ui/Button'
import { HelpTip } from '../../ui/HelpTip'
import { Segmented } from '../../ui/Segmented'
import { Select, type SelectOption } from '../../ui/Select'
import { useReadingStore, effectiveMotionTier } from '../../reading/store'
import { useSystemReducedMotion } from '../../reading/useSystemReducedMotion'
import { BODY_FONT_FAMILIES, bodyFontPreview, cjkFontPreview, monoFontPreview } from '../../reading/fonts'
import {
  READING_BODY_FONTS,
  TYPOGRAPHY_DEFAULTS,
  type MotionTier,
  type ReadingCjkFont,
  type ReadingFlow,
  type ReadingFontSize,
  type ReadingLeading,
  type ReadingMeasure,
  type ReadingMonoFont,
} from '../../reading/types'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import s from './Settings.module.css'

type Labelled<T extends string> = Array<{ value: T; labelKey: MessageKey }>

const FONT_SIZE_OPTIONS: Labelled<ReadingFontSize> = [
  { value: '14', labelKey: 'settings.readingFsSm' },
  { value: '15', labelKey: 'settings.readingFsMd' },
  { value: '16', labelKey: 'settings.readingFsLg' },
  { value: '18', labelKey: 'settings.readingFsXl' },
]

const LEADING_OPTIONS: Labelled<ReadingLeading> = [
  { value: 'tight', labelKey: 'settings.readingLeadingTight' },
  { value: 'regular', labelKey: 'settings.readingLeadingRegular' },
  { value: 'loose', labelKey: 'settings.readingLeadingLoose' },
]

const FLOW_OPTIONS: Labelled<ReadingFlow> = [
  { value: 'compact', labelKey: 'settings.readingFlowCompact' },
  { value: 'regular', labelKey: 'settings.readingFlowRegular' },
  { value: 'airy', labelKey: 'settings.readingFlowAiry' },
]

const MEASURE_OPTIONS: Labelled<ReadingMeasure> = [
  { value: '60', labelKey: 'settings.readingMeasure60' },
  { value: '70', labelKey: 'settings.readingMeasure70' },
  { value: '80', labelKey: 'settings.readingMeasure80' },
  { value: '90', labelKey: 'settings.readingMeasure90' },
  { value: 'full', labelKey: 'settings.readingMeasureFull' },
]

const CJK_FONT_OPTIONS: Labelled<ReadingCjkFont> = [
  { value: 'noto-sans-sc', labelKey: 'settings.readingCjkNotoSans' },
  { value: 'pingfang', labelKey: 'settings.readingCjkPingFang' },
  { value: 'songti', labelKey: 'settings.readingCjkSongti' },
]

const MONO_FONT_OPTIONS: Array<{ value: ReadingMonoFont; label: string } | { value: ReadingMonoFont; labelKey: MessageKey }> = [
  { value: 'jetbrains-mono', label: 'JetBrains Mono' },
  { value: 'geist-mono', label: 'Geist Mono' },
  { value: 'ibm-plex-mono', label: 'IBM Plex Mono' },
  { value: 'system', labelKey: 'settings.readingMonoSystem' },
]

const MOTION_OPTIONS: Labelled<MotionTier> = [
  { value: 'standard', labelKey: 'settings.motionStandard' },
  { value: 'calm', labelKey: 'settings.motionCalm' },
  { value: 'none', labelKey: 'settings.motionNone' },
]

const BODY_FONT_OPTIONS: SelectOption[] = READING_BODY_FONTS.map((font) => ({
  value: font,
  label: BODY_FONT_FAMILIES[font],
  previewFont: bodyFontPreview(font),
}))

const TYPOGRAPHY_KEYS = Object.keys(TYPOGRAPHY_DEFAULTS) as Array<keyof typeof TYPOGRAPHY_DEFAULTS>

export function AppearancePage() {
  const t = useT()
  const st = useReadingStore()
  const systemReduced = useSystemReducedMotion()
  const motion = effectiveMotionTier(st, systemReduced)
  const atDefaults = TYPOGRAPHY_KEYS.every((key) => st[key] === TYPOGRAPHY_DEFAULTS[key])

  const opts = <T extends string>(table: Labelled<T>) => table.map((o) => ({ value: o.value, label: t(o.labelKey) }))

  const cjkOptions: SelectOption[] = CJK_FONT_OPTIONS.map((o) => ({
    value: o.value,
    label: t(o.labelKey),
    previewFont: cjkFontPreview(o.value),
  }))
  const headingOptions: SelectOption[] = [{ value: 'body', label: t('settings.readingHeadingSameAsBody') }, ...BODY_FONT_OPTIONS]
  const monoOptions: SelectOption[] = MONO_FONT_OPTIONS.map((o) => ({
    value: o.value,
    label: 'label' in o ? o.label : t(o.labelKey),
    previewFont: monoFontPreview(o.value),
  }))

  return (
    <>
      <Section titleKey="settings.sectionTheme">
        <ThemeSettings />
      </Section>

      <Section titleKey="settings.sectionReading">
        <div className={s.settingRow}>
          <div className={s.settingRowLabel}>{t('settings.readingFs')}</div>
          <Segmented options={opts(FONT_SIZE_OPTIONS)} value={st.fontSize} onChange={st.setFontSize} label={t('settings.readingFs')} />
        </div>

        <div className={s.settingRow}>
          <div className={s.settingRowLabel}>{t('settings.readingLeading')}</div>
          <Segmented options={opts(LEADING_OPTIONS)} value={st.leading} onChange={st.setLeading} label={t('settings.readingLeading')} />
        </div>

        <div className={s.settingRow}>
          <div className={s.settingRowLabel}>{t('settings.readingFlow')}</div>
          <Segmented options={opts(FLOW_OPTIONS)} value={st.flow} onChange={st.setFlow} label={t('settings.readingFlow')} />
        </div>

        <div className={s.settingRow}>
          <div className={`${s.settingRowLabel} ${s.withHelp}`}>
            {t('settings.readingMeasure')}
            <HelpTip content={t('settings.readingMeasureHelp')} />
          </div>
          <Segmented options={opts(MEASURE_OPTIONS)} value={st.measure} onChange={st.setMeasure} label={t('settings.readingMeasure')} />
        </div>

        <div className={s.settingRow}>
          <div className={s.settingRowLabel}>{t('settings.readingBodyFont')}</div>
          <Select
            size="sm"
            className={s.fontSelect}
            label={t('settings.readingBodyFont')}
            value={st.bodyFont}
            options={BODY_FONT_OPTIONS}
            onChange={(next) => st.setBodyFont(next as typeof st.bodyFont)}
          />
        </div>

        <div className={s.settingRow}>
          <div className={s.settingRowLabel}>{t('settings.readingCjkFont')}</div>
          <Select
            size="sm"
            className={s.fontSelect}
            label={t('settings.readingCjkFont')}
            value={st.cjkFont}
            options={cjkOptions}
            onChange={(next) => st.setCjkFont(next as typeof st.cjkFont)}
          />
        </div>

        <div className={s.settingRow}>
          <div className={s.settingRowLabel}>{t('settings.readingHeadingFont')}</div>
          <Select
            size="sm"
            className={s.fontSelect}
            label={t('settings.readingHeadingFont')}
            value={st.headingFont}
            options={headingOptions}
            onChange={(next) => st.setHeadingFont(next as typeof st.headingFont)}
          />
        </div>

        <div className={s.settingRow}>
          <div className={s.settingRowLabel}>{t('settings.readingMonoFont')}</div>
          <Select
            size="sm"
            className={s.fontSelect}
            label={t('settings.readingMonoFont')}
            value={st.monoFont}
            options={monoOptions}
            onChange={(next) => st.setMonoFont(next as typeof st.monoFont)}
          />
        </div>

        <ReadingSample />

        <div className={s.readingReset}>
          <Button size="sm" disabled={atDefaults} onClick={st.resetTypography}>
            {t('settings.readingReset')}
          </Button>
        </div>

        <div className={s.settingRow}>
          <div>
            <div className={s.settingRowLabel}>{t('settings.motion')}</div>
            <div className={s.settingRowHint}>{t('settings.motionHint')}</div>
          </div>
          <Segmented options={opts(MOTION_OPTIONS)} value={motion} onChange={st.setMotion} label={t('settings.motion')} />
        </div>
      </Section>
    </>
  )
}
