export interface ReadingRange {
  readonly min: number
  readonly max: number
  readonly step: number
}

export const READING_FONT_SIZE: ReadingRange = { min: 12, max: 22, step: 1 }
export const READING_LEADING: ReadingRange = { min: 1.3, max: 2.2, step: 0.05 }
export const READING_FLOW: ReadingRange = { min: 0.5, max: 3, step: 0.05 }
export const READING_HEADING_GAP: ReadingRange = { min: 0.25, max: 2, step: 0.05 }
export const READING_MEASURE: ReadingRange = { min: 40, max: 110, step: 5 }

export const READING_MEASURE_FULL = 'full'
/**
 * **中文正文的硬上限**(2026-12-06)。`ch` 是拉丁 0 的宽度,中文一个字 1em;
 * 80ch 在中文里是 48 字/行,远超 20–35 的舒适区。34em 在默认 16px 下约 544px,
 * 即 34 个汉字;`full` 不再等于 100%,而是「到这条上限为止」。
 */
export const READING_MEASURE_CJK_MAX_EM = 34
export type ReadingMeasure = number | typeof READING_MEASURE_FULL

export const READING_MEASURE_STOPS: ReadingRange = {
  min: READING_MEASURE.min,
  max: READING_MEASURE.max + READING_MEASURE.step,
  step: READING_MEASURE.step,
}

export function measureToStop(measure: ReadingMeasure): number {
  return measure === READING_MEASURE_FULL ? READING_MEASURE_STOPS.max : measure
}

export function stopToMeasure(stop: number): ReadingMeasure {
  return stop >= READING_MEASURE_STOPS.max ? READING_MEASURE_FULL : stop
}

export const READING_CJK_PER_LATIN = 0.6

export const READING_BODY_FONTS = ['schibsted', 'geist', 'inter', 'dm-sans', 'ibm-plex-sans', 'lora', 'merriweather', 'noto-serif'] as const
export type ReadingBodyFont = (typeof READING_BODY_FONTS)[number]

export const READING_CJK_FONTS = ['noto-sans-sc', 'pingfang', 'songti'] as const
export type ReadingCjkFont = (typeof READING_CJK_FONTS)[number]

export const READING_HEADING_FONTS = ['body', ...READING_BODY_FONTS] as const
export type ReadingHeadingFont = (typeof READING_HEADING_FONTS)[number]

export const READING_MONO_FONTS = ['jetbrains-mono', 'geist-mono', 'ibm-plex-mono', 'system'] as const
export type ReadingMonoFont = (typeof READING_MONO_FONTS)[number]

export const MOTION_TIERS = ['standard', 'calm', 'none'] as const
export type MotionTier = (typeof MOTION_TIERS)[number]

export interface ReadingMetrics {
  fontSize: number
  leading: number
  flow: number
  headingGap: number
  measure: ReadingMeasure
}

export interface ReadingAxes extends ReadingMetrics {
  bodyFont: ReadingBodyFont
  cjkFont: ReadingCjkFont
  headingFont: ReadingHeadingFont
  monoFont: ReadingMonoFont
  motion: MotionTier
  motionChosen: boolean
}

export const DEFAULT_READING_AXES: ReadingAxes = {
  fontSize: 15,
  leading: 1.75,
  flow: 1.25,
  headingGap: 1,
  measure: 56,
  bodyFont: 'schibsted',
  cjkFont: 'noto-sans-sc',
  headingFont: 'body',
  monoFont: 'jetbrains-mono',
  motion: 'standard',
  motionChosen: false,
}

export const TYPOGRAPHY_DEFAULTS: Omit<ReadingAxes, 'motion' | 'motionChosen'> = {
  fontSize: DEFAULT_READING_AXES.fontSize,
  leading: DEFAULT_READING_AXES.leading,
  flow: DEFAULT_READING_AXES.flow,
  headingGap: DEFAULT_READING_AXES.headingGap,
  measure: DEFAULT_READING_AXES.measure,
  bodyFont: DEFAULT_READING_AXES.bodyFont,
  cjkFont: DEFAULT_READING_AXES.cjkFont,
  headingFont: DEFAULT_READING_AXES.headingFont,
  monoFont: DEFAULT_READING_AXES.monoFont,
}

export const READING_PERSIST_VERSION = 4

const FONT_SIZE_V1_TO_V2: Readonly<Record<string, string>> = { '13': '14', '14': '15', '15': '16', '16': '17' }
const FONT_SIZE_V2_TO_V3: Readonly<Record<string, string>> = { '17': '18' }
const DENSITY_V2_TO_RHYTHM: Readonly<Record<string, { leading: string; flow: string }>> = {
  compact: { leading: 'tight', flow: 'compact' },
  comfortable: { leading: 'regular', flow: 'regular' },
  relaxed: { leading: 'loose', flow: 'airy' },
}
const COLUMN_V2_TO_MEASURE: Readonly<Record<string, string>> = { standard: '80', wide: '90', full: 'full' }
const LEADING_V3_TO_V4: Readonly<Record<string, number>> = { tight: 1.6, regular: 1.75, loose: 1.9 }
const FLOW_V3_TO_V4: Readonly<Record<string, number>> = { compact: 1, regular: 1.25, airy: 2 }

function numberFromText(value: unknown): unknown {
  return typeof value === 'string' && value !== '' && Number.isFinite(Number(value)) ? Number(value) : value
}

function remap<T>(table: Readonly<Record<string, T>>, value: unknown): T | undefined {
  return typeof value === 'string' && Object.hasOwn(table, value) ? table[value] : undefined
}

export function migrateReadingAxes(persisted: unknown, version: number): unknown {
  if (typeof persisted !== 'object' || persisted === null) return persisted
  let state = persisted as Record<string, unknown>
  if (version < 2) state = { ...state, fontSize: remap(FONT_SIZE_V1_TO_V2, state.fontSize) ?? state.fontSize }
  if (version < 3) {
    const { density, column, ...rest } = state
    state = {
      ...rest,
      fontSize: remap(FONT_SIZE_V2_TO_V3, rest.fontSize) ?? rest.fontSize,
      ...remap(DENSITY_V2_TO_RHYTHM, density),
      ...(remap(COLUMN_V2_TO_MEASURE, column) === undefined ? {} : { measure: remap(COLUMN_V2_TO_MEASURE, column) }),
    }
  }
  if (version < 4) {
    state = {
      ...state,
      fontSize: numberFromText(state.fontSize),
      leading: remap(LEADING_V3_TO_V4, state.leading) ?? state.leading,
      flow: remap(FLOW_V3_TO_V4, state.flow) ?? state.flow,
      measure: numberFromText(state.measure),
    }
  }
  return state
}

function clamp<T extends string>(table: readonly T[], value: unknown, fallback: T): T {
  return table.includes(value as T) ? (value as T) : fallback
}

function inRange(range: ReadingRange, value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(range.max, Math.max(range.min, value))
}

export function clampReadingAxes(raw: Partial<ReadingAxes> | undefined): ReadingAxes {
  return {
    fontSize: inRange(READING_FONT_SIZE, raw?.fontSize, DEFAULT_READING_AXES.fontSize),
    leading: inRange(READING_LEADING, raw?.leading, DEFAULT_READING_AXES.leading),
    flow: inRange(READING_FLOW, raw?.flow, DEFAULT_READING_AXES.flow),
    headingGap: inRange(READING_HEADING_GAP, raw?.headingGap, DEFAULT_READING_AXES.headingGap),
    measure:
      raw?.measure === READING_MEASURE_FULL
        ? READING_MEASURE_FULL
        : inRange(READING_MEASURE, raw?.measure, DEFAULT_READING_AXES.measure as number),
    bodyFont: clamp(READING_BODY_FONTS, raw?.bodyFont, DEFAULT_READING_AXES.bodyFont),
    cjkFont: clamp(READING_CJK_FONTS, raw?.cjkFont, DEFAULT_READING_AXES.cjkFont),
    headingFont: clamp(READING_HEADING_FONTS, raw?.headingFont, DEFAULT_READING_AXES.headingFont),
    monoFont: clamp(READING_MONO_FONTS, raw?.monoFont, DEFAULT_READING_AXES.monoFont),
    motion: clamp(MOTION_TIERS, raw?.motion, DEFAULT_READING_AXES.motion),
    motionChosen: raw?.motionChosen === true,
  }
}

export function readingVars(metrics: ReadingMetrics): Record<string, string> {
  return {
    '--pr-fs': `${metrics.fontSize}px`,
    '--pr-lh': String(metrics.leading),
    '--pr-flow-k': String(metrics.flow),
    '--pr-heading-gap-k': String(metrics.headingGap),
    ...(metrics.measure === READING_MEASURE_FULL
      ? { '--pr-col': `min(100%, ${READING_MEASURE_CJK_MAX_EM}em)` }
      : { '--pr-measure': String(metrics.measure) }),
  }
}

export function motionTier(axes: ReadingAxes, systemPrefersReduced: boolean): MotionTier {
  if (axes.motionChosen) return axes.motion
  return systemPrefersReduced ? 'none' : axes.motion
}
