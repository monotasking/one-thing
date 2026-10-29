import type { THEME_ACCENT_PRESETS, ThemeAccent, ThemeMode } from '@onething/contract/theme'

export const ACCENT_PRESET_COLORS: Readonly<Record<(typeof THEME_ACCENT_PRESETS)[number], Readonly<Record<ThemeMode, string>>>> = {
  blue: { light: '#205EA6', dark: '#4385BE' },
  purple: { light: '#5E409D', dark: '#8B7EC8' },
  green: { light: '#66800B', dark: '#879A39' },
  orange: { light: '#BC5215', dark: '#DA702C' },
  pink: { light: '#A02F6F', dark: '#CE5D97' },
  cyan: { light: '#24837B', dark: '#3AA99F' },
  red: { light: '#AF3029', dark: '#D14D41' },
}

const ACCENT_TINT_ALPHA: Readonly<Record<ThemeMode, number>> = { light: 0.2, dark: 0.3 }

function tintOf(hex: string, mode: ThemeMode): string {
  const channel = (start: number) => Number.parseInt(hex.slice(start, start + 2), 16)
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${ACCENT_TINT_ALPHA[mode]})`
}

export function accentOverrides(accent: ThemeAccent, mode: ThemeMode): Readonly<Record<string, string>> {
  if (accent === 'theme') return {}
  const color = ACCENT_PRESET_COLORS[accent][mode]
  return { accent: color, accentMain: color, accentSub: tintOf(color, mode) }
}
