import type { ThemeMode, ThemeSummary } from '@onething/contract/theme'
import afterRainNight from './builtin/after-rain-night.json' with { type: 'json' }
import afterRainRainbow from './builtin/after-rain-rainbow.json' with { type: 'json' }
import catppuccin from './builtin/catppuccin.json' with { type: 'json' }
import catppuccinLatte from './builtin/catppuccin-latte.json' with { type: 'json' }
import dracula from './builtin/dracula.json' with { type: 'json' }
import flexoki from './builtin/flexoki.json' with { type: 'json' }
import githubDark from './builtin/github-dark.json' with { type: 'json' }
import githubLight from './builtin/github-light.json' with { type: 'json' }
import gruvboxDark from './builtin/gruvbox-dark.json' with { type: 'json' }
import gruvboxLight from './builtin/gruvbox-light.json' with { type: 'json' }
import nord from './builtin/nord.json' with { type: 'json' }
import oneDark from './builtin/one-dark.json' with { type: 'json' }
import oneLight from './builtin/one-light.json' with { type: 'json' }
import onething from './builtin/onething.json' with { type: 'json' }
import paperInk from './builtin/paper-ink.json' with { type: 'json' }
import rosePine from './builtin/rose-pine.json' with { type: 'json' }
import solarizedDark from './builtin/solarized-dark.json' with { type: 'json' }
import solarizedLight from './builtin/solarized-light.json' with { type: 'json' }
import tokyoNight from './builtin/tokyo-night.json' with { type: 'json' }
import { generateCSSVariables, isThemeTokenOverridable, pickHighlightTokenOverrides } from './theme-css-mapper.js'
import { resolveThemeHighlights } from './theme-highlight-styles.js'
import { extractPreviewColors } from './theme-preview-colors.js'
import { resolveTheme } from './theme-resolver.js'
import { generateShellRoleVariables } from './theme-shell-roles.js'
import { generateSkinVariables } from './theme-skin.js'
import type { Theme } from './theme-types.js'
import { resolveThemeUI } from './theme-ui-styles.js'

export const DEFAULT_THEME_ID = 'onething'

export const BUILTIN_THEMES: readonly Theme[] = [
  onething,
  flexoki,
  dracula,
  nord,
  tokyoNight,
  catppuccin,
  catppuccinLatte,
  solarizedLight,
  solarizedDark,
  gruvboxLight,
  gruvboxDark,
  oneLight,
  oneDark,
  githubLight,
  githubDark,
  rosePine,
  paperInk,
  afterRainRainbow,
  afterRainNight,
] as Theme[]

export function findBuiltinTheme(id: string): Theme | undefined {
  return BUILTIN_THEMES.find((theme) => theme.id === id)
}

export function colorSchemeOf(theme: Theme): ThemeSummary['colorScheme'] {
  if (theme.colorScheme) return theme.colorScheme
  const app = theme.theme.bg?.app
  if (typeof app === 'object' && app !== null && 'dark' in app && 'light' in app) return 'both'
  const firstDef = theme.defs ? Object.values(theme.defs)[0] : undefined
  if (typeof firstDef === 'object' && firstDef !== null && 'dark' in firstDef && 'light' in firstDef) return 'both'
  return 'dark'
}

export function themeHasMode(theme: Theme, mode: ThemeMode): boolean {
  const scheme = colorSchemeOf(theme)
  return scheme === 'both' || scheme === mode
}

function themePreviewOf(theme: Theme, mode: ThemeMode): ThemeSummary['preview'] {
  const colors = extractPreviewColors(theme, mode)
  return { background: colors.bg, sidebar: colors.sidebar, accent: colors.accent, text: colors.text }
}

export function themeSummaryOf(theme: Theme): ThemeSummary {
  const colorScheme = colorSchemeOf(theme)
  return {
    id: theme.id,
    name: theme.name,
    colorScheme,
    preview: themePreviewOf(theme, colorScheme === 'light' ? 'light' : 'dark'),
    ...(colorScheme === 'both' ? { lightPreview: themePreviewOf(theme, 'light') } : {}),
  }
}

function overridableTokens(tokenOverrides: Readonly<Record<string, string>>): Record<string, string> | undefined {
  const kept = Object.entries(tokenOverrides).filter(([token, value]) => isThemeTokenOverridable(token) && value.trim().length > 0)
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}

export function themeVariables(theme: Theme, mode: ThemeMode, tokenOverrides: Readonly<Record<string, string>> = {}): Record<string, string> {
  const overrides = overridableTokens(tokenOverrides)
  const colors = resolveTheme(theme, mode, overrides)
  const ui = resolveThemeUI(theme, mode, colors)
  const highlights = resolveThemeHighlights(theme, mode, colors, ui['ui.surface.codeBlock'].bg, pickHighlightTokenOverrides(overrides))
  return {
    ...generateCSSVariables(colors, highlights, ui),
    ...generateSkinVariables(undefined),
    ...generateShellRoleVariables(theme.shellRoles, mode),
  }
}
