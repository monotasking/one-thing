export const READING_FONT_SIZES = ['14', '15', '16', '18'] as const
export type ReadingFontSize = (typeof READING_FONT_SIZES)[number]

export const READING_LEADINGS = ['tight', 'regular', 'loose'] as const
export type ReadingLeading = (typeof READING_LEADINGS)[number]

export const READING_FLOWS = ['compact', 'regular', 'airy'] as const
export type ReadingFlow = (typeof READING_FLOWS)[number]

export const READING_MEASURES = ['60', '70', '80', '90', 'full'] as const
export type ReadingMeasure = (typeof READING_MEASURES)[number]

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

export interface ReadingAxes {
  fontSize: ReadingFontSize
  leading: ReadingLeading
  flow: ReadingFlow
  measure: ReadingMeasure
  bodyFont: ReadingBodyFont
  cjkFont: ReadingCjkFont
  headingFont: ReadingHeadingFont
  monoFont: ReadingMonoFont
  motion: MotionTier
  motionChosen: boolean
}

export const DEFAULT_READING_AXES: ReadingAxes = {
  fontSize: '15',
  leading: 'regular',
  flow: 'regular',
  measure: '80',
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
  measure: DEFAULT_READING_AXES.measure,
  bodyFont: DEFAULT_READING_AXES.bodyFont,
  cjkFont: DEFAULT_READING_AXES.cjkFont,
  headingFont: DEFAULT_READING_AXES.headingFont,
  monoFont: DEFAULT_READING_AXES.monoFont,
}

export const READING_PERSIST_VERSION = 3

const FONT_SIZE_V1_TO_V2: Readonly<Record<string, string>> = { '13': '14', '14': '15', '15': '16', '16': '17' }
const FONT_SIZE_V2_TO_V3: Readonly<Record<string, ReadingFontSize>> = { '17': '18' }
const DENSITY_V2_TO_RHYTHM: Readonly<Record<string, { leading: ReadingLeading; flow: ReadingFlow }>> = {
  compact: { leading: 'tight', flow: 'compact' },
  comfortable: { leading: 'regular', flow: 'regular' },
  relaxed: { leading: 'loose', flow: 'airy' },
}
const COLUMN_V2_TO_MEASURE: Readonly<Record<string, ReadingMeasure>> = { standard: '80', wide: '90', full: 'full' }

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
  return state
}

function clamp<T extends string>(table: readonly T[], value: unknown, fallback: T): T {
  return table.includes(value as T) ? (value as T) : fallback
}

export function clampReadingAxes(raw: Partial<ReadingAxes> | undefined): ReadingAxes {
  return {
    fontSize: clamp(READING_FONT_SIZES, raw?.fontSize, DEFAULT_READING_AXES.fontSize),
    leading: clamp(READING_LEADINGS, raw?.leading, DEFAULT_READING_AXES.leading),
    flow: clamp(READING_FLOWS, raw?.flow, DEFAULT_READING_AXES.flow),
    measure: clamp(READING_MEASURES, raw?.measure, DEFAULT_READING_AXES.measure),
    bodyFont: clamp(READING_BODY_FONTS, raw?.bodyFont, DEFAULT_READING_AXES.bodyFont),
    cjkFont: clamp(READING_CJK_FONTS, raw?.cjkFont, DEFAULT_READING_AXES.cjkFont),
    headingFont: clamp(READING_HEADING_FONTS, raw?.headingFont, DEFAULT_READING_AXES.headingFont),
    monoFont: clamp(READING_MONO_FONTS, raw?.monoFont, DEFAULT_READING_AXES.monoFont),
    motion: clamp(MOTION_TIERS, raw?.motion, DEFAULT_READING_AXES.motion),
    motionChosen: raw?.motionChosen === true,
  }
}

export function motionTier(axes: ReadingAxes, systemPrefersReduced: boolean): MotionTier {
  if (axes.motionChosen) return axes.motion
  return systemPrefersReduced ? 'none' : axes.motion
}
