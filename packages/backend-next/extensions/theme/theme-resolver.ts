import type { ColorValue, SemanticHighlightToken, Theme, ThemeDefs, ThemeHighlightGroup } from './theme-types.js'
import { type ResolvedColorValue, SEMANTIC_HIGHLIGHT_TOKEN_SET } from './theme-semantic-tokens.js'
import { applyThemeColorSemantics } from './theme-color-semantics.js'


function isDirectColorValue(value: string): boolean {
  return (
    value.startsWith('#') ||
    value.startsWith('rgb') ||
    value.startsWith('hsl') ||
    value.startsWith('var(') ||
    value.startsWith('linear-gradient') ||
    value.startsWith('radial-gradient') ||
    value.startsWith('color-mix') ||
    value === 'transparent' ||
    value === 'inherit' ||
    value === 'currentColor' ||
    value === 'none' ||
    /^\d/.test(value) ||
    value.startsWith('inset ')
  )
}

export function resolveColorValue(
  value: ColorValue,
  defs: ThemeDefs,
  resolvedMap: Map<string, ResolvedColorValue>,
  visited: Set<string> = new Set()
): ResolvedColorValue {
  if (typeof value === 'object' && value !== null && 'dark' in value && 'light' in value) {
    return {
      dark: resolveColorValue(value.dark, defs, resolvedMap, new Set(visited)) as string,
      light: resolveColorValue(value.light, defs, resolvedMap, new Set(visited)) as string,
    }
  }

  if (typeof value === 'string') {
    if (isDirectColorValue(value)) {
      return value
    }

    if (value.startsWith('fx-')) {
      return `var(--${value})`
    }

    const refName = value

    if (visited.has(refName)) {
      return '#ff00ff'
    }
    visited.add(refName)

    if (defs[refName] !== undefined) {
      return resolveColorValue(defs[refName], defs, resolvedMap, visited)
    }

    if (resolvedMap.has(refName)) {
      return resolvedMap.get(refName)!
    }
    return value
  }

  return String(value)
}

function flattenObject(
  obj: Record<string, any>,
  prefix: string = '',
  result: Record<string, ColorValue> = {}
): Record<string, ColorValue> {
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key

    if (value !== null && typeof value === 'object' && !('dark' in value && 'light' in value)) {
      flattenObject(value, fullKey, result)
    } else if (value !== undefined) {
      result[fullKey] = value as ColorValue
    }
  }
  return result
}

export function resolveTheme(
  theme: Theme,
  mode: 'dark' | 'light',
  tokenOverrides?: Record<string, string>
): Record<string, string> {
  const resolved: Record<string, string> = {}
  const resolvedMap = new Map<string, ResolvedColorValue>()
  const defs = { ...(theme.defs || {}) }

  const flatColors = flattenObject(theme.theme as unknown as Record<string, any>)

  const rootOverrides = pickRootThemeTokenOverrides(tokenOverrides)
  seedThemeTokenOverrides(defs, flatColors, rootOverrides)

  const explicitPrimary = flatColors.primary
  if (
    explicitPrimary !== undefined &&
    !(typeof explicitPrimary === 'string' && (explicitPrimary === 'accent' || explicitPrimary === 'accentMain'))
  ) {
    defs.primary = explicitPrimary
    defs.accent = explicitPrimary
    defs.accentMain = explicitPrimary
    flatColors.accent = explicitPrimary
    flatColors.accentMain = explicitPrimary
  }

  seedThemeTokenOverrides(defs, flatColors, rootOverrides)

  for (const [path, value] of Object.entries(flatColors)) {
    const resolvedValue = resolveColorValue(value, defs, resolvedMap, new Set())

    let finalValue: string
    if (typeof resolvedValue === 'object' && 'dark' in resolvedValue) {
      finalValue = resolvedValue[mode]
    } else {
      finalValue = resolvedValue
    }

    resolved[path] = finalValue
    resolvedMap.set(path, resolvedValue)

    const lastSegment = path.split('.').pop()
    if (lastSegment && !resolvedMap.has(lastSegment)) {
      resolvedMap.set(lastSegment, resolvedValue)
    }
  }

  if (!resolved['accentLight']) {
    resolved['accentLight'] = resolved['accentSub'] || resolved['accent'] || '#4385BE'
  }

  applyThemeTokenOverrides(resolved, tokenOverrides)

  applyThemeColorSemantics(resolved, mode)

  applyThemeTokenOverrides(resolved, tokenOverrides)

  return resolved
}

function pickRootThemeTokenOverrides(
  tokenOverrides: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!tokenOverrides) return undefined
  const root: Record<string, string> = {}
  for (const [token, value] of Object.entries(tokenOverrides)) {
    if (!token.includes('.')) root[token] = value
  }
  return Object.keys(root).length ? root : undefined
}

function seedThemeTokenOverrides(
  defs: ThemeDefs,
  flatColors: Record<string, any>,
  rootOverrides: Record<string, string> | undefined
): void {
  if (!rootOverrides) return
  for (const [token, value] of Object.entries(rootOverrides)) {
    defs[token] = value
    flatColors[token] = value
  }
}

function applyThemeTokenOverrides(
  resolved: Record<string, string>,
  tokenOverrides: Record<string, string> | undefined
): void {
  if (!tokenOverrides) return

  for (const [token, value] of Object.entries(tokenOverrides)) {
    resolved[token] = value
  }

  if (
    typeof tokenOverrides.accent === 'string' &&
    tokenOverrides.accentRgb === undefined &&
    /^#[0-9a-f]{6}$/i.test(tokenOverrides.accent)
  ) {
    delete resolved.accentRgb
  }
}

export function isSemanticHighlightToken(value: string): value is SemanticHighlightToken {
  return SEMANTIC_HIGHLIGHT_TOKEN_SET.has(value)
}

export function isHighlightLink(value: ThemeHighlightGroup): value is { link: string } {
  return typeof value === 'object' && value !== null && 'link' in value
}

export function buildResolvedMap(resolvedTheme: Record<string, string>): Map<string, ResolvedColorValue> {
  const resolvedMap = new Map<string, ResolvedColorValue>()
  for (const [path, value] of Object.entries(resolvedTheme)) {
    resolvedMap.set(path, value)
    const lastSegment = path.split('.').pop()
    if (lastSegment && !resolvedMap.has(lastSegment)) {
      resolvedMap.set(lastSegment, value)
    }
  }
  return resolvedMap
}

export function selectModeValue(value: ResolvedColorValue, mode: 'dark' | 'light'): string {
  return typeof value === 'object' && 'dark' in value ? value[mode] : value
}

export function resolveThemeDefinitionColors(
  theme: Theme,
  mode: 'dark' | 'light',
  resolvedTheme: Record<string, string>
): Record<string, string> {
  const defs = theme.defs || {}
  const resolvedMap = buildResolvedMap(resolvedTheme)
  const resolvedDefs: Record<string, string> = {}

  for (const [key, value] of Object.entries(defs)) {
    try {
      resolvedDefs[key] = selectModeValue(resolveColorValue(value, defs, resolvedMap, new Set()), mode)
    } catch {
      // Invalid optional palette entries should not block semantic UI fallback.
    }
  }

  for (const key of ['purple', 'cyan', 'green', 'orange', 'yellow', 'brown', 'blue', 'nord_blue'] as const) {
    if (resolvedDefs[key] && !resolvedDefs[`b30.${key}`]) {
      resolvedDefs[`b30.${key}`] = resolvedDefs[key]
    }
  }

  return resolvedDefs
}

export function getResolvedThemeValue(
  resolvedTheme: Record<string, string>,
  ...paths: string[]
): string | undefined {
  for (const path of paths) {
    const value = resolvedTheme[path]
    if (value !== undefined) return value
  }
  return undefined
}
