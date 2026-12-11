import type { ITheme } from '@xterm/xterm'


const COLOR_VARS: Readonly<Record<string, string>> = {
  background: '--term-bg',
  foreground: '--term-fg',
  cursor: '--term-cursor',
  cursorAccent: '--term-bg',
  selectionBackground: '--term-selection',
  black: '--term-black',
  red: '--term-red',
  green: '--term-green',
  yellow: '--term-yellow',
  blue: '--term-blue',
  magenta: '--term-magenta',
  cyan: '--term-cyan',
  white: '--term-white',
  brightBlack: '--term-bright-black',
  brightRed: '--term-bright-red',
  brightGreen: '--term-bright-green',
  brightYellow: '--term-bright-yellow',
  brightBlue: '--term-bright-blue',
  brightMagenta: '--term-bright-magenta',
  brightCyan: '--term-bright-cyan',
  brightWhite: '--term-bright-white',
}

const FONT_FAMILY_VAR = '--font-mono'
const FONT_SIZE_VAR = '--fs-meta'

const FIND_MATCH_VAR = '--term-find-match'
const FIND_ACTIVE_VAR = '--term-find-active'

export interface TerminalFindFace {
  matchBackground: string
  matchOverviewRuler: string
  activeMatchBackground: string
  activeMatchColorOverviewRuler: string
}

export interface TerminalFace {
  theme: ITheme
  fontFamily?: string
  fontSize?: number
  find?: TerminalFindFace
}

export function pxOf(raw: string): number | undefined {
  const value = Number.parseFloat(raw.trim())
  return Number.isFinite(value) && value > 0 ? value : undefined
}

export function terminalFaceFrom(read: (name: string) => string): TerminalFace {
  const theme: Record<string, string> = {}
  for (const [key, cssVar] of Object.entries(COLOR_VARS)) {
    const value = read(cssVar).trim()
    if (value) theme[key] = value
  }
  const fontFamily = read(FONT_FAMILY_VAR).trim() || undefined
  const fontSize = pxOf(read(FONT_SIZE_VAR))
  const match = read(FIND_MATCH_VAR).trim()
  const active = read(FIND_ACTIVE_VAR).trim()
  const find: TerminalFindFace | undefined =
    match && active
      ? {
          matchBackground: match,
          matchOverviewRuler: match,
          activeMatchBackground: active,
          activeMatchColorOverviewRuler: active,
        }
      : undefined
  return {
    theme: theme as ITheme,
    ...(fontFamily ? { fontFamily } : {}),
    ...(fontSize ? { fontSize } : {}),
    ...(find ? { find } : {}),
  }
}

export function currentTerminalFace(): TerminalFace {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return terminalFaceFrom(() => '')
  }
  const style = getComputedStyle(document.documentElement)
  return terminalFaceFrom((name) => style.getPropertyValue(name))
}
