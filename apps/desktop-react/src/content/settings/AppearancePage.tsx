import { memo, useCallback, useState } from 'react'
import { SettingsBlock, SettingsPage } from './SettingsPage'
import { ThemeSettings } from './ThemeSettings'
import { ReadingSample } from './ReadingSample'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Segmented } from '../../ui/Segmented'
import { Select, type SelectOption } from '../../ui/Select'
import { Slider } from '../../ui/Slider'
import { useReadingStore, effectiveMotionTier } from '../../reading/store'
import { useSystemReducedMotion } from '../../reading/useSystemReducedMotion'
import { BODY_FONT_FAMILIES, bodyFontPreview, cjkFontPreview, monoFontPreview } from '../../reading/fonts'
import {
  READING_BODY_FONTS,
  READING_FLOW,
  READING_FONT_SIZE,
  READING_HEADING_GAP,
  READING_LEADING,
  READING_MEASURE,
  TYPOGRAPHY_DEFAULTS,
  readingPresetOf,
  type MotionTier,
  type ReadingCjkFont,
  type ReadingMetrics,
  type ReadingMonoFont,
  type ReadingPresetId,
  type ReadingRange,
} from '../../reading/types'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { ChevronRight } from '../../components/icons'
import s from './AppearancePage.module.css'

type Labelled<T extends string> = Array<{ value: T; labelKey: MessageKey }>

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

const PRESET_OPTIONS: Labelled<ReadingPresetId> = [
  { value: 'compact', labelKey: 'settings.readingPresetCompact' },
  { value: 'standard', labelKey: 'settings.readingPresetStandard' },
  { value: 'relaxed', labelKey: 'settings.readingPresetRelaxed' },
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
  return (
    <SettingsPage titleKey="settings.pageAppearance">
      <ThemeSettings />
      <ReadingSettings />
      <MotionSettings />
    </SettingsPage>
  )
}

function MetricRow({
  testId,
  labelKey,
  helpKey,
  range,
  value,
  format,
  onSlide,
  onSlideCancel,
  onCommit,
}: {
  testId: string
  labelKey: MessageKey
  helpKey?: MessageKey
  range: ReadingRange
  value: number
  format: (value: number) => string
  onSlide: (value: number) => void
  onSlideCancel: () => void
  onCommit: (value: number) => void
}) {
  const t = useT()
  return (
    <Row label={t(labelKey)} help={helpKey ? t(helpKey) : undefined} dense className={s.axisRow}>
      <div className={s.axis}>
        <Slider
          value={value}
          min={range.min}
          max={range.max}
          step={range.step}
          label={t(labelKey)}
          format={format}
          knob="always"
          testId={testId}
          onSlide={onSlide}
          onSlideCancel={onSlideCancel}
          onCommit={onCommit}
        />
        <span className={s.axisValue}>{format(value)}</span>
      </div>
    </Row>
  )
}

function ReadingSettings() {
  const t = useT()
  const fontSize = useReadingStore((state) => state.fontSize)
  const leading = useReadingStore((state) => state.leading)
  const flow = useReadingStore((state) => state.flow)
  const headingGap = useReadingStore((state) => state.headingGap)
  const measure = useReadingStore((state) => state.measure)
  const [draft, setDraft] = useState<Partial<ReadingMetrics>>({})
  const clearDraft = useCallback(() => setDraft({}), [])
  const metrics: ReadingMetrics = { fontSize, leading, flow, headingGap, measure, ...draft }
  const store = useReadingStore.getState()

  const commit = <V,>(apply: (value: V) => void, value: V) => {
    apply(value)
    clearDraft()
  }
  const times = (value: number) => t('settings.readingTimes', { n: value.toFixed(2) })
  const preset = readingPresetOf(metrics)
  const [fine, setFine] = useState(() => preset === undefined)

  return (
    <SettingsBlock title={t('settings.sectionReading')} actions={<ReadingReset />}>
      <RowGroup className={s.reading}>
        <ReadingSample metrics={metrics} />
        <div className={s.controls}>
          <Row label={t('settings.readingPreset')} wrap>
            <Segmented
              options={PRESET_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
              value={preset ?? ('' as ReadingPresetId)}
              onChange={store.setPreset}
              label={t('settings.readingPreset')}
              data-testid="reading-preset"
            />
          </Row>
          <ReadingFontRows />
          <Row
            label={
              <ButtonBase className={s.fineTrigger} aria-expanded={fine} data-testid="reading-advanced" onClick={() => setFine(!fine)}>
                <ChevronRight strokeWidth={1.75} aria-hidden="true" />
                {t('settings.readingAdvanced')}
              </ButtonBase>
            }
          />
          {fine ? (
            <>
            <MetricRow
              testId="reading-font-size"
              labelKey="settings.readingFs"
              range={READING_FONT_SIZE}
              value={metrics.fontSize}
              format={(value) => t('settings.readingPx', { n: value })}
              onSlide={(value) => setDraft({ fontSize: value })}
              onSlideCancel={clearDraft}
              onCommit={(value) => commit(store.setFontSize, value)}
            />

            <MetricRow
              testId="reading-leading"
              labelKey="settings.readingLeading"
              range={READING_LEADING}
              value={metrics.leading}
              format={(value) => value.toFixed(2)}
              onSlide={(value) => setDraft({ leading: value })}
              onSlideCancel={clearDraft}
              onCommit={(value) => commit(store.setLeading, value)}
            />

            <MetricRow
              testId="reading-flow"
              labelKey="settings.readingFlow"
              helpKey="settings.readingFlowHelp"
              range={READING_FLOW}
              value={metrics.flow}
              format={times}
              onSlide={(value) => setDraft({ flow: value })}
              onSlideCancel={clearDraft}
              onCommit={(value) => commit(store.setFlow, value)}
            />

            <MetricRow
              testId="reading-heading-gap"
              labelKey="settings.readingHeadingGap"
              helpKey="settings.readingHeadingGapHelp"
              range={READING_HEADING_GAP}
              value={metrics.headingGap}
              format={times}
              onSlide={(value) => setDraft({ headingGap: value })}
              onSlideCancel={clearDraft}
              onCommit={(value) => commit(store.setHeadingGap, value)}
            />

            <MetricRow
              testId="reading-measure"
              labelKey="settings.readingMeasure"
              helpKey="settings.readingMeasureHelp"
              range={READING_MEASURE}
              value={metrics.measure}
              format={(value) => t('settings.readingMeasurePercent', { n: value })}
              onSlide={(value) => setDraft({ measure: value })}
              onSlideCancel={clearDraft}
              onCommit={(value) => commit(store.setMeasure, value)}
            />
            </>
          ) : null}
        </div>
      </RowGroup>
    </SettingsBlock>
  )
}

const ReadingFontRows = memo(function ReadingFontRows() {
  const t = useT()
  const bodyFont = useReadingStore((state) => state.bodyFont)
  const cjkFont = useReadingStore((state) => state.cjkFont)
  const headingFont = useReadingStore((state) => state.headingFont)
  const monoFont = useReadingStore((state) => state.monoFont)
  const store = useReadingStore.getState()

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
      <Row label={t('settings.readingBodyFont')}>
        <Select
          size="sm"
          className={s.fontSelect}
          label={t('settings.readingBodyFont')}
          value={bodyFont}
          options={BODY_FONT_OPTIONS}
          onChange={(next) => store.setBodyFont(next as typeof bodyFont)}
        />
      </Row>

      <Row label={t('settings.readingCjkFont')}>
        <Select
          size="sm"
          className={s.fontSelect}
          label={t('settings.readingCjkFont')}
          value={cjkFont}
          options={cjkOptions}
          onChange={(next) => store.setCjkFont(next as typeof cjkFont)}
        />
      </Row>

      <Row label={t('settings.readingHeadingFont')}>
        <Select
          size="sm"
          className={s.fontSelect}
          label={t('settings.readingHeadingFont')}
          value={headingFont}
          options={headingOptions}
          onChange={(next) => store.setHeadingFont(next as typeof headingFont)}
        />
      </Row>

      <Row label={t('settings.readingMonoFont')}>
        <Select
          size="sm"
          className={s.fontSelect}
          label={t('settings.readingMonoFont')}
          value={monoFont}
          options={monoOptions}
          onChange={(next) => store.setMonoFont(next as typeof monoFont)}
        />
      </Row>
    </>
  )
})

const ReadingReset = memo(function ReadingReset() {
  const t = useT()
  const st = useReadingStore()
  if (TYPOGRAPHY_KEYS.every((key) => st[key] === TYPOGRAPHY_DEFAULTS[key])) return null
  return (
    <Button variant="ghost" onClick={st.resetTypography}>
      {t('settings.readingReset')}
    </Button>
  )
})

const MotionSettings = memo(function MotionSettings() {
  const t = useT()
  const st = useReadingStore()
  const motion = effectiveMotionTier(st, useSystemReducedMotion())
  return (
    <SettingsBlock>
      <RowGroup>
        <Row label={t('settings.motion')} help={t('settings.motionHint')} wrap>
          <Segmented
            options={MOTION_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
            value={motion}
            onChange={st.setMotion}
            label={t('settings.motion')}
          />
        </Row>
      </RowGroup>
    </SettingsBlock>
  )
})
