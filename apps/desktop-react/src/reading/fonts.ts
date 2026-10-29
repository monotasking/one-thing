import type { ReadingBodyFont, ReadingCjkFont, ReadingMonoFont } from './types'

export const BODY_FONT_FAMILIES = {
  schibsted: 'Schibsted Grotesk',
  geist: 'Geist',
  inter: 'Inter',
  'dm-sans': 'DM Sans',
  'ibm-plex-sans': 'IBM Plex Sans',
  lora: 'Lora',
  merriweather: 'Merriweather',
  'noto-serif': 'Noto Serif',
} as const satisfies Record<ReadingBodyFont, string>

export const CJK_FONT_FAMILIES = {
  'noto-sans-sc': ['Noto Sans SC'],
  pingfang: ['PingFang SC', 'Noto Sans SC'],
  songti: ['Songti SC', 'Noto Sans SC'],
} as const satisfies Record<ReadingCjkFont, readonly string[]>

export const MONO_FONT_FAMILIES = {
  'jetbrains-mono': 'JetBrains Mono',
  'geist-mono': 'Geist Mono',
  'ibm-plex-mono': 'IBM Plex Mono',
  system: null,
} as const satisfies Record<ReadingMonoFont, string | null>

const quoted = (family: string) => `'${family}'`
const MONO_FALLBACK = 'ui-monospace, SFMono-Regular, Menlo, monospace'

export function bodyFontPreview(font: ReadingBodyFont): string {
  return `${quoted(BODY_FONT_FAMILIES[font])}, var(--pr-font-cjk), var(--pr-font-fallback)`
}

export function cjkFontPreview(font: ReadingCjkFont): string {
  return `${CJK_FONT_FAMILIES[font].map(quoted).join(', ')}, var(--pr-font-fallback)`
}

export function monoFontPreview(font: ReadingMonoFont): string {
  const family = MONO_FONT_FAMILIES[font]
  return family === null ? MONO_FALLBACK : `${quoted(family)}, ${MONO_FALLBACK}`
}
