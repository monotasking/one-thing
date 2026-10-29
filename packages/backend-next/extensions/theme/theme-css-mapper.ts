import type { SemanticHighlightToken, SemanticUIToken } from './theme-types.js'
import {
  SEMANTIC_HIGHLIGHT_TOKENS,
  SEMANTIC_UI_TOKENS,
  THEME_NEUTRAL_COLOR_TOKENS,
} from './theme-semantic-tokens.js'
import type { ResolvedHighlightStyle, ResolvedUIStyle, ThemeNeutralColorToken } from './theme-semantic-tokens.js'
import { deriveRegionOverlay } from './theme-role-mapping.js'
import { guaranteeMinMixOpacity } from './theme-color-math.js'



export const CSS_VAR_MAP: Record<string, string[]> = {
  'primary': ['--color-primary', '--primary'],
  'primaryHover': ['--color-primary-hover'],
  'primaryBg': ['--color-primary-bg'],
  'primaryBgHover': ['--color-primary-bg-hover'],
  'primaryBorder': ['--color-primary-border'],
  'primaryText': ['--color-primary-text'],
  'primaryLight': ['--color-primary-light'],
  'accent': ['--accent', '--accent-main'],
  'accentMain': ['--accent-main'],
  'accentSub': ['--accent-sub'],
  'accentLight': ['--accent-light'],  // Used by buttons and gradients
  'accentRgb': ['--accent-rgb'],

  'bg.app': ['--bg-app', '--bg'],
  'bg.sidebar': ['--bg-sidebar', '--panel-2'],
  'bg.chat': ['--bg-chat', '--chat-canvas'],
  'bg.panel': ['--bg-panel', '--panel'],
  'bg.elevated': ['--bg-elevated'],
  'bg.floating': ['--bg-floating'],

  'bg.message.user': ['--bg-message-user', '--user-bubble', '--gradient-user-bubble'],
  'bg.message.userSolid': ['--bg-message-user-solid'],
  'bg.message.ai': ['--bg-message-ai'],
  'bg.message.system': ['--bg-message-system'],
  'bg.message.error': ['--bg-message-error'],
  'bg.message.hover': ['--bg-message-hover'],

  'bg.toolCall': ['--bg-tool-call'],
  'bg.toolCallHover': ['--bg-tool-call-hover'],
  'bg.toolResult': ['--bg-tool-result'],
  'bg.toolError': ['--bg-tool-error'],
  'bg.toolSuccess': ['--bg-tool-success'],

  'bg.input': ['--bg-input'],
  'bg.inputFocus': ['--bg-input-focus'],
  'bg.inputDisabled': ['--bg-input-disabled'],

  'bg.btn.primary': ['--bg-btn-primary'],
  'bg.btn.primaryHover': ['--bg-btn-primary-hover'],
  'bg.btn.secondary': ['--bg-btn-secondary'],
  'bg.btn.secondaryHover': ['--bg-btn-secondary-hover'],
  'bg.btn.ghost': ['--bg-btn-ghost'],
  'bg.btn.ghostHover': ['--bg-btn-ghost-hover'],
  'bg.btn.danger': ['--bg-btn-danger'],
  'bg.btn.dangerHover': ['--bg-btn-danger-hover'],

  'bg.code.inline': ['--bg-code-inline'],
  'bg.code.block': ['--bg-code-block'],
  'bg.code.header': ['--bg-code-header'],

  'bg.menu': ['--bg-menu'],
  'bg.menuItemHover': ['--bg-menu-item-hover'],
  'bg.menuItemActive': ['--bg-menu-item-active'],
  'bg.tooltip': ['--bg-tooltip'],
  'bg.modal': ['--bg-modal'],
  'bg.modalOverlay': ['--bg-modal-overlay'],

  'bg.selected': ['--bg-selected', '--session-highlight'],
  'bg.selectedHover': ['--bg-selected-hover'],
  'bg.highlight': ['--bg-highlight'],
  'bg.hover': ['--bg-hover', '--hover', '--overlay-hover'],
  'bg.active': ['--bg-active', '--active', '--overlay-active'],

  'text.primary': ['--text-primary', '--text'],
  'text.secondary': ['--text-secondary'],
  'text.muted': ['--text-muted', '--muted'],
  'text.faint': ['--text-faint'],
  'text.error': ['--text-error'],
  'text.warning': ['--text-warning'],
  'text.success': ['--text-success'],

  'text.user.primary': ['--text-user-primary'],
  'text.user.secondary': ['--text-user-secondary'],
  'text.ai.primary': ['--text-ai-primary', '--ai-text'],
  'text.ai.secondary': ['--text-ai-secondary'],
  'text.ai.thinking': ['--text-ai-thinking'],
  'text.system': ['--text-system'],

  'text.llmWaiting': ['--text-llm-waiting'],
  'text.toolCalling': ['--text-tool-calling'],
  'text.toolWaiting': ['--text-tool-waiting'],
  'text.streaming': ['--text-streaming'],
  'text.timestamp': ['--text-timestamp'],
  'text.timestampHover': ['--text-timestamp-hover'],

  'text.tool.name': ['--text-tool-name'],
  'text.tool.args': ['--text-tool-args'],
  'text.tool.result': ['--text-tool-result'],
  'text.tool.error': ['--text-tool-error'],
  'text.tool.label': ['--text-tool-label'],

  'text.sidebar.title': ['--text-sidebar-title'],
  'text.sidebar.item': ['--text-sidebar-item'],
  'text.sidebar.itemActive': ['--text-sidebar-item-active'],
  'text.sidebar.itemHover': ['--text-sidebar-item-hover'],
  'text.sidebar.muted': ['--text-sidebar-muted'],
  'text.sidebar.count': ['--text-sidebar-count'],

  'text.input': ['--text-input', '--editor-caret'],
  'text.inputPlaceholder': ['--text-input-placeholder'],
  'text.inputDisabled': ['--text-input-disabled'],

  'text.code.inline': ['--text-code-inline'],
  'text.code.block': ['--text-code-block'],
  'text.code.comment': ['--text-code-comment', '--hljs-comment'],
  'text.code.keyword': ['--text-code-keyword', '--hljs-keyword'],
  'text.code.string': ['--text-code-string', '--hljs-string'],
  'text.code.number': ['--text-code-number', '--hljs-number'],
  'text.code.function': ['--text-code-function', '--hljs-function'],
  'text.code.variable': ['--text-code-variable', '--hljs-variable'],
  'text.code.operator': ['--text-code-operator', '--hljs-operator'],
  'text.code.type': ['--text-code-type', '--hljs-type'],
  'text.code.property': ['--text-code-property', '--hljs-property'],
  'text.code.punctuation': ['--text-code-punctuation', '--hljs-punctuation'],

  'text.link': ['--text-link'],
  'text.linkHover': ['--text-link-hover'],
  'text.linkVisited': ['--text-link-visited'],
  'text.linkExternal': ['--text-link-external'],

  'text.btn.primary': ['--text-btn-primary'],
  'text.btn.secondary': ['--text-btn-secondary'],
  'text.btn.ghost': ['--text-btn-ghost'],
  'text.btn.danger': ['--text-btn-danger'],
  'text.btn.disabled': ['--text-btn-disabled'],

  'text.label': ['--text-label'],
  'text.helper': ['--text-helper'],
  'text.validationError': ['--text-validation-error'],
  'text.validationSuccess': ['--text-validation-success'],

  'text.menu.item': ['--text-menu-item'],
  'text.menu.itemHover': ['--text-menu-item-hover'],
  'text.menu.itemActive': ['--text-menu-item-active'],
  'text.menu.header': ['--text-menu-header'],
  'text.tooltip': ['--text-tooltip'],
  'text.modalTitle': ['--text-modal-title'],
  'text.modalBody': ['--text-modal-body'],

  'border.default': ['--border-default', '--border'],
  'border.subtle': ['--border-subtle'],
  'border.strong': ['--border-strong'],
  'border.accent': ['--border-accent'],
  'border.error': ['--border-error'],
  'border.success': ['--border-success'],
  'border.warning': ['--border-warning'],
  'border.input': ['--border-input'],
  'border.inputFocus': ['--border-input-focus'],
  'border.inputError': ['--border-input-error'],
  'border.message': ['--border-message'],
  'border.messageUser': ['--border-message-user', '--user-bubble-border'],
  'border.code': ['--border-code'],
  'border.divider': ['--border-divider'],

  'shadow.xs': ['--shadow-xs'],
  'shadow.sm': ['--shadow-sm'],
  'shadow.md': ['--shadow-md'],
  'shadow.lg': ['--shadow-lg', '--shadow'],
  'shadow.xl': ['--shadow-xl'],
  'shadow.inner': ['--shadow-inner'],
  'shadow.glow.accent': ['--shadow-glow-accent', '--shadow-glow'],
  'shadow.glow.error': ['--shadow-glow-error'],
  'shadow.elevated': ['--shadow-elevated'],
  'shadow.floating': ['--shadow-floating'],

  'effects.gradientUserBubble': ['--gradient-user-bubble'],
  'effects.gradientAiBubble': ['--gradient-ai-bubble'],
  'effects.gradientAccent': ['--gradient-accent'],
  'effects.overlayHover': ['--overlay-hover'],
  'effects.overlayActive': ['--overlay-active'],
  'effects.overlayDisabled': ['--overlay-disabled'],
  'effects.blurBackdrop': ['--blur-backdrop'],

  'color.danger': ['--color-danger', '--danger'],
  'color.dangerBg': ['--color-danger-bg'],
  'color.dangerBgHover': ['--color-danger-bg-hover'],
  'color.dangerBorder': ['--color-danger-border'],
  'color.dangerText': ['--color-danger-text'],
  'color.dangerLight': ['--color-danger-light'],
  'color.warning': ['--color-warning'],
  'color.warningBg': ['--color-warning-bg'],
  'color.warningBgHover': ['--color-warning-bg-hover'],
  'color.warningBorder': ['--color-warning-border'],
  'color.warningText': ['--color-warning-text'],
  'color.warningLight': ['--color-warning-light'],
  'color.success': ['--color-success'],
  'color.successBg': ['--color-success-bg'],
  'color.successBgHover': ['--color-success-bg-hover'],
  'color.successBorder': ['--color-success-border'],
  'color.successText': ['--color-success-text'],
  'color.successLight': ['--color-success-light'],
  'color.info': ['--color-info'],
  'color.infoBg': ['--color-info-bg'],
  'color.infoBgHover': ['--color-info-bg-hover'],
  'color.infoBorder': ['--color-info-border'],
  'color.infoText': ['--color-info-text'],
  'color.infoLight': ['--color-info-light'],

  'neutral.primaryText': ['--color-neutral-primary-text', '--neutral-primary-text', '--text-color-primary'],
  'neutral.regularText': ['--color-neutral-regular-text', '--neutral-regular-text', '--text-color-regular'],
  'neutral.secondaryText': ['--color-neutral-secondary-text', '--neutral-secondary-text', '--text-color-secondary'],
  'neutral.placeholderText': ['--color-neutral-placeholder-text', '--neutral-placeholder-text', '--text-color-placeholder'],
  'neutral.disabledText': ['--color-neutral-disabled-text', '--neutral-disabled-text', '--text-color-disabled'],
  'neutral.darkerBorder': ['--color-neutral-darker-border', '--neutral-darker-border', '--border-color-darker'],
  'neutral.darkBorder': ['--color-neutral-dark-border', '--neutral-dark-border', '--border-color-dark'],
  'neutral.baseBorder': ['--color-neutral-base-border', '--neutral-base-border', '--border-color-base'],
  'neutral.lightBorder': ['--color-neutral-light-border', '--neutral-light-border', '--border-color-light'],
  'neutral.lighterBorder': ['--color-neutral-lighter-border', '--neutral-lighter-border', '--border-color-lighter'],
  'neutral.extraLightBorder': ['--color-neutral-extra-light-border', '--neutral-extra-light-border', '--border-color-extra-light'],
  'neutral.darkerFill': ['--color-neutral-darker-fill', '--neutral-darker-fill', '--fill-color-darker'],
  'neutral.darkFill': ['--color-neutral-dark-fill', '--neutral-dark-fill', '--fill-color-dark'],
  'neutral.baseFill': ['--color-neutral-base-fill', '--neutral-base-fill', '--fill-color-base'],
  'neutral.lightFill': ['--color-neutral-light-fill', '--neutral-light-fill', '--fill-color-light'],
  'neutral.lighterFill': ['--color-neutral-lighter-fill', '--neutral-lighter-fill', '--fill-color-lighter'],
  'neutral.extraLightFill': ['--color-neutral-extra-light-fill', '--neutral-extra-light-fill', '--fill-color-extra-light'],
  'neutral.blankFill': ['--color-neutral-blank-fill', '--neutral-blank-fill', '--fill-color-blank'],
  'neutral.basicBlack': ['--color-neutral-basic-black', '--neutral-basic-black', '--color-black'],
  'neutral.basicWhite': ['--color-neutral-basic-white', '--neutral-basic-white', '--color-white'],
  'neutral.transparent': ['--color-neutral-transparent', '--neutral-transparent', '--color-transparent'],
  'neutral.pageBackground': ['--color-neutral-page-background', '--neutral-page-background', '--bg-color-page'],
  'neutral.baseBackground': ['--color-neutral-base-background', '--neutral-base-background', '--bg-color-base'],
  'neutral.overlayBackground': ['--color-neutral-overlay-background', '--neutral-overlay-background', '--bg-color-overlay'],

  'diff.addBg': ['--diff-add-bg'],
  'diff.addText': ['--diff-add-text'],
  'diff.delBg': ['--diff-del-bg'],
  'diff.delText': ['--diff-del-text'],
  'diff.hunkBg': ['--diff-hunk-bg'],
  'diff.hunkText': ['--diff-hunk-text'],
}

const HIGHLIGHT_LEGACY_FG_VAR_MAP: Partial<Record<SemanticHighlightToken, string[]>> = {
  'syntax.plain': ['--text-code-inline', '--text-code-block'],
  'syntax.comment': ['--text-code-comment', '--hljs-comment', '--syntax-comment'],
  'syntax.keyword': ['--text-code-keyword', '--hljs-keyword', '--syntax-keyword'],
  'syntax.string': ['--text-code-string', '--hljs-string', '--syntax-string'],
  'syntax.number': ['--text-code-number', '--hljs-number', '--syntax-number'],
  'syntax.function': ['--text-code-function', '--hljs-function', '--syntax-func'],
  'syntax.variable': ['--text-code-variable', '--hljs-variable'],
  'syntax.property': ['--text-code-property', '--hljs-property'],
  'syntax.type': ['--text-code-type', '--hljs-type'],
  'syntax.operator': ['--text-code-operator', '--hljs-operator'],
  'syntax.punctuation': ['--text-code-punctuation', '--hljs-punctuation', '--syntax-punct'],
}

export const HIGHLIGHT_TOKEN_ALIASES: Readonly<Record<string, SemanticHighlightToken>> = {
  'text.code.inline': 'syntax.plain',
  'text.code.block': 'syntax.plain',
  'text.code.comment': 'syntax.comment',
  'text.code.keyword': 'syntax.keyword',
  'text.code.string': 'syntax.string',
  'text.code.number': 'syntax.number',
  'text.code.function': 'syntax.function',
  'text.code.variable': 'syntax.variable',
  'text.code.operator': 'syntax.operator',
  'text.code.type': 'syntax.type',
  'text.code.property': 'syntax.property',
  'text.code.punctuation': 'syntax.punctuation',
}

const SEMANTIC_HIGHLIGHT_TOKEN_SET: ReadonlySet<string> = new Set(SEMANTIC_HIGHLIGHT_TOKENS)

export function isHighlightAliasToken(token: string): boolean {
  return Object.prototype.hasOwnProperty.call(HIGHLIGHT_TOKEN_ALIASES, token)
}

export function canonicalHighlightToken(token: string): SemanticHighlightToken | null {
  if (SEMANTIC_HIGHLIGHT_TOKEN_SET.has(token)) return token as SemanticHighlightToken
  if (!isHighlightAliasToken(token)) return null
  return HIGHLIGHT_TOKEN_ALIASES[token]
}

export function isThemeTokenOverridable(token: string): boolean {
  if (Object.prototype.hasOwnProperty.call(CSS_VAR_MAP, token)) return true
  return canonicalHighlightToken(token) !== null
}

export function themeTokenCssVariables(token: string): string[] {
  const canonical = canonicalHighlightToken(token)
  if (canonical) {
    return [highlightVarName(canonical, 'fg'), ...(HIGHLIGHT_LEGACY_FG_VAR_MAP[canonical] || [])]
  }
  return CSS_VAR_MAP[token] ?? []
}

export function pickHighlightTokenOverrides(
  tokenOverrides?: Record<string, string>
): Partial<Record<SemanticHighlightToken, string>> | undefined {
  if (!tokenOverrides) return undefined
  const picked: Partial<Record<SemanticHighlightToken, string>> = {}
  let found = false
  for (const pass of ['alias', 'canonical'] as const) {
    for (const [token, value] of Object.entries(tokenOverrides)) {
      const canonical = canonicalHighlightToken(token)
      if (!canonical) continue
      if ((pass === 'alias') !== isHighlightAliasToken(token)) continue
      picked[canonical] = value
      found = true
    }
  }
  return found ? picked : undefined
}

type UIStyleField = keyof ResolvedUIStyle

const UI_ALIAS_VAR_MAP: Partial<Record<SemanticUIToken, Partial<Record<UIStyleField, string[]>>>> = {
  'ui.surface.elevated': {
    shadow: ['--shadow-elevated'],
  },
  'ui.surface.floating': {
    shadow: ['--shadow-floating'],
  },
  'ui.table.headerBg': {
    bg: ['--ui-table-header-bg'],
  },
  'ui.table.rowBg': {
    bg: ['--ui-table-row-bg'],
  },
  'ui.table.border': {
    border: ['--ui-table-border'],
  },
  'ui.category.1.icon': {
    fg: ['--ui-category-1-icon'],
  },
  'ui.category.1.badgeBg': {
    bg: ['--ui-category-1-badge-bg'],
  },
  'ui.category.1.badgeText': {
    fg: ['--ui-category-1-badge-text'],
  },
  'ui.category.2.icon': {
    fg: ['--ui-category-2-icon'],
  },
  'ui.category.2.badgeBg': {
    bg: ['--ui-category-2-badge-bg'],
  },
  'ui.category.2.badgeText': {
    fg: ['--ui-category-2-badge-text'],
  },
  'ui.category.3.icon': {
    fg: ['--ui-category-3-icon'],
  },
  'ui.category.3.badgeBg': {
    bg: ['--ui-category-3-badge-bg'],
  },
  'ui.category.3.badgeText': {
    fg: ['--ui-category-3-badge-text'],
  },
  'ui.category.4.icon': {
    fg: ['--ui-category-4-icon'],
  },
  'ui.category.4.badgeBg': {
    bg: ['--ui-category-4-badge-bg'],
  },
  'ui.category.4.badgeText': {
    fg: ['--ui-category-4-badge-text'],
  },
  'ui.category.5.icon': {
    fg: ['--ui-category-5-icon'],
  },
  'ui.category.5.badgeBg': {
    bg: ['--ui-category-5-badge-bg'],
  },
  'ui.category.5.badgeText': {
    fg: ['--ui-category-5-badge-text'],
  },
  'ui.category.6.icon': {
    fg: ['--ui-category-6-icon'],
  },
  'ui.category.6.badgeBg': {
    bg: ['--ui-category-6-badge-bg'],
  },
  'ui.category.6.badgeText': {
    fg: ['--ui-category-6-badge-text'],
  },
  'ui.category.7.icon': {
    fg: ['--ui-category-7-icon'],
  },
  'ui.category.7.badgeBg': {
    bg: ['--ui-category-7-badge-bg'],
  },
  'ui.category.7.badgeText': {
    fg: ['--ui-category-7-badge-text'],
  },
}

function highlightVarName(token: SemanticHighlightToken, suffix: string): string {
  return `--hg-${token.replace(/\./g, '-')}-${suffix}`
}

function camelToKebab(value: string): string {
  return value.replace(/[A-Z]/g, match => `-${match.toLowerCase()}`)
}

function uiVarName(token: SemanticUIToken, suffix: UIStyleField): string {
  return `--${camelToKebab(token).replace(/\./g, '-')}-${suffix}`
}

function neutralRgbVarName(token: ThemeNeutralColorToken): string {
  return `--color-neutral-${camelToKebab(token)}-rgb`
}

function getFontStyleParts(fontStyle: string | undefined): {
  fontStyle: string
  fontWeight: string
  textDecoration: string
} {
  const value = fontStyle || 'normal'
  return {
    fontStyle: value.includes('italic') ? 'italic' : 'normal',
    fontWeight: value.includes('bold') ? '700' : '400',
    textDecoration: value.includes('underline') ? 'underline' : 'none',
  }
}

function addHighlightCSSVariables(
  result: Record<string, string>,
  resolvedHighlights: Record<SemanticHighlightToken, ResolvedHighlightStyle>
): void {
  for (const [token, style] of Object.entries(resolvedHighlights) as Array<[SemanticHighlightToken, ResolvedHighlightStyle]>) {
    const fontStyleParts = getFontStyleParts(style.fontStyle)

    if (style.fg) {
      result[highlightVarName(token, 'fg')] = style.fg
      const legacyVars = HIGHLIGHT_LEGACY_FG_VAR_MAP[token] || []
      for (const cssVar of legacyVars) {
        result[cssVar] = style.fg
      }
    }

    result[highlightVarName(token, 'bg')] = style.bg || 'transparent'
    result[highlightVarName(token, 'font-style')] = fontStyleParts.fontStyle
    result[highlightVarName(token, 'font-weight')] = fontStyleParts.fontWeight
    result[highlightVarName(token, 'text-decoration')] = fontStyleParts.textDecoration
  }
}

function addUICSSVariables(
  result: Record<string, string>,
  resolvedUI: Record<SemanticUIToken, ResolvedUIStyle>
): void {

  for (const [token, style] of Object.entries(resolvedUI) as Array<[SemanticUIToken, ResolvedUIStyle]>) {
    for (const field of ['fg', 'bg', 'border', 'ring', 'shadow'] as UIStyleField[]) {
      const value = style[field]
      if (!value) continue

      result[uiVarName(token, field)] = value

      const aliasVars = UI_ALIAS_VAR_MAP[token]?.[field] || []
      for (const cssVar of aliasVars) {
        result[cssVar] = value
      }
    }
  }
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100) / 100}%`
}

function addTableMixCSSVariables(result: Record<string, string>): void {
  const tableBg = result['--ui-surface-chat-bg'] || result['--ui-surface-app-bg'] || result['--panel'] || result['--bg']
  const primaryText = result['--ui-text-primary-fg'] || result['--text']
  const mutedText = result['--ui-text-muted-fg'] || result['--muted'] || primaryText
  if (!tableBg || !primaryText) return

  result['--app-table-head-mix-percent'] = formatPercent(
    guaranteeMinMixOpacity(primaryText, tableBg, 4, 0.02)
  )
  result['--app-table-border-mix-percent'] = formatPercent(
    guaranteeMinMixOpacity(primaryText, tableBg, 5, 0.02)
  )
  result['--app-table-strong-border-mix-percent'] = formatPercent(
    guaranteeMinMixOpacity(primaryText, tableBg, 7, 0.028)
  )
  if (mutedText) {
    result['--app-table-stripe-mix-percent'] = formatPercent(
      guaranteeMinMixOpacity(mutedText, tableBg, 5, 0.014)
    )
  }
}

export const REGION_OVERLAY_VAR_NAMES = [
  '--ui-sidebar-row-ink',
  '--ui-sidebar-row-fg',
  '--ui-sidebar-rail-bg',
  '--ui-sidebar-rail-hover-bg',
  '--ui-sidebar-rail-active-bg',
  '--ui-sidebar-rail-muted-fg',
  '--ui-settings-row-hover-bg',
  '--ui-settings-row-active-bg',
  '--ui-state-hover-accent-bg',
  '--ui-state-hover-accent-strong-bg',
  '--ui-state-hover-raised-bg',
] as const

function addRegionOverlayCSSVariables(result: Record<string, string>): void {
  const ink = result['--ui-text-primary-fg'] || result['--text-primary'] || result['--text']
  const sidebarBg = result['--ui-sidebar-surface-bg']
    || result['--ui-surface-sidebar-bg']
    || result['--ui-surface-app-bg']
    || result['--bg-app']
  const accent = result['--ui-accent-primary-fg'] || result['--color-primary'] || result['--accent']
  const settingsSurface = result['--ui-surface-panel-bg'] || result['--bg-panel'] || result['--ui-surface-elevated-bg']

  const assign = (name: string, value: string | undefined): void => {
    if (value) result[name] = value
  }

  if (ink && sidebarBg) {
    result['--ui-sidebar-row-ink'] = ink
    assign('--ui-sidebar-row-fg', deriveRegionOverlay(ink, sidebarBg, 'sidebarRowFg'))
    assign('--ui-sidebar-item-hover-bg', deriveRegionOverlay(ink, sidebarBg, 'sidebarRowHover'))
    assign('--ui-sidebar-item-active-bg', deriveRegionOverlay(ink, sidebarBg, 'sidebarRowActive'))
    const railBg = deriveRegionOverlay(ink, sidebarBg, 'sidebarRailBg')
    assign('--ui-sidebar-rail-bg', railBg)
    const railBase = railBg || sidebarBg
    assign('--ui-sidebar-rail-hover-bg', deriveRegionOverlay(ink, railBase, 'sidebarRailHover'))
    assign('--ui-sidebar-rail-active-bg', deriveRegionOverlay(ink, railBase, 'sidebarRailActive'))
    assign('--ui-sidebar-rail-muted-fg', deriveRegionOverlay(ink, railBase, 'sidebarRailMuted'))
  }

  if (accent && settingsSurface) {
    assign('--ui-settings-row-hover-bg', deriveRegionOverlay(accent, settingsSurface, 'settingsRowHover'))
    assign('--ui-settings-row-active-bg', deriveRegionOverlay(accent, settingsSurface, 'settingsRowActive'))
    assign('--ui-state-hover-accent-bg', deriveRegionOverlay(accent, settingsSurface, 'stateHoverAccent'))
    assign(
      '--ui-state-hover-accent-strong-bg',
      deriveRegionOverlay(accent, settingsSurface, 'stateHoverAccentStrong')
    )
  }

  const hoverSurface = result['--ui-state-hover-bg']
  if (ink && hoverSurface) {
    assign('--ui-state-hover-raised-bg', deriveRegionOverlay(ink, hoverSurface, 'stateHoverRaised'))
  }
}

function hexToRgbTriplet(hex: string): string | null {
  if (!hex || !hex.startsWith('#')) return null

  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
  if (!result) return null

  const r = parseInt(result[1], 16)
  const g = parseInt(result[2], 16)
  const b = parseInt(result[3], 16)

  return `${r}, ${g}, ${b}`
}

export function generateCSSVariables(
  resolvedTheme: Record<string, string>,
  resolvedHighlights?: Record<SemanticHighlightToken, ResolvedHighlightStyle>,
  resolvedUI?: Record<SemanticUIToken, ResolvedUIStyle>
): Record<string, string> {
  const result: Record<string, string> = {}

  for (const [themePath, value] of Object.entries(resolvedTheme)) {
    const cssVars = CSS_VAR_MAP[themePath]
    if (cssVars) {
      for (const cssVar of cssVars) {
        result[cssVar] = value
      }
    }
  }

  if (resolvedHighlights) {
    addHighlightCSSVariables(result, resolvedHighlights)
  }

  if (resolvedUI) {
    addUICSSVariables(result, resolvedUI)
  }

  addTableMixCSSVariables(result)
  addRegionOverlayCSSVariables(result)

  const bgAppColor = result['--bg-app'] || resolvedTheme['bg.app']
  if (bgAppColor) {
    const bgRgb = hexToRgbTriplet(bgAppColor)
    if (bgRgb) {
      result['--bg-rgb'] = bgRgb
    }
  }

  if (!result['--accent-rgb']) {
    const accentColor = resolvedTheme['accent']
    if (accentColor) {
      const accentRgb = hexToRgbTriplet(accentColor)
      if (accentRgb) {
        result['--accent-rgb'] = accentRgb
      }
    }
  }

  const sidebarColor = result['--bg-sidebar'] || resolvedTheme['bg.sidebar']
  if (sidebarColor) {
    const sidebarRgb = hexToRgbTriplet(sidebarColor)
    if (sidebarRgb) {
      result['--sidebar-rgb'] = sidebarRgb
    }
  }

  const semanticColorPaths: [string, string][] = [
    ['primary', '--color-primary-rgb'],
    ['primary', '--primary-rgb'],
    ['color.danger', '--color-danger-rgb'],
    ['color.warning', '--color-warning-rgb'],
    ['color.success', '--color-success-rgb'],
    ['color.info', '--color-info-rgb'],
    ['text.error', '--text-error-rgb'],
    ['text.warning', '--text-warning-rgb'],
    ['text.success', '--text-success-rgb'],
  ]

  for (const [path, cssVar] of semanticColorPaths) {
    const color = resolvedTheme[path]
    if (color) {
      const rgb = hexToRgbTriplet(color)
      if (rgb) result[cssVar] = rgb
    }
  }

  for (const token of THEME_NEUTRAL_COLOR_TOKENS) {
    const color = resolvedTheme[`neutral.${token}`]
    if (!color) continue

    const rgb = hexToRgbTriplet(color)
    if (rgb) result[neutralRgbVarName(token)] = rgb
  }

  return result
}

export function generateCSSStyleString(
  cssVariables: Record<string, string>
): string {
  return Object.entries(cssVariables)
    .map(([varName, value]) => `${varName}: ${value};`)
    .join('\n')
}

export function getAllCSSVariableNames(): string[] {
  const allVars = new Set<string>()
  for (const vars of Object.values(CSS_VAR_MAP)) {
    for (const varName of vars) {
      allVars.add(varName)
    }
  }
  for (const token of SEMANTIC_HIGHLIGHT_TOKENS) {
    allVars.add(highlightVarName(token, 'fg'))
    allVars.add(highlightVarName(token, 'bg'))
    allVars.add(highlightVarName(token, 'font-style'))
    allVars.add(highlightVarName(token, 'font-weight'))
    allVars.add(highlightVarName(token, 'text-decoration'))
  }
  for (const token of SEMANTIC_UI_TOKENS) {
    for (const field of ['fg', 'bg', 'border', 'ring', 'shadow'] as UIStyleField[]) {
      allVars.add(uiVarName(token, field))
    }
    for (const varsByField of Object.values(UI_ALIAS_VAR_MAP[token] || {})) {
      for (const varName of varsByField || []) {
        allVars.add(varName)
      }
    }
  }
  for (const varName of REGION_OVERLAY_VAR_NAMES) {
    allVars.add(varName)
  }
  allVars.add('--color-primary-rgb')
  allVars.add('--primary-rgb')
  for (const token of THEME_NEUTRAL_COLOR_TOKENS) {
    allVars.add(neutralRgbVarName(token))
  }
  return Array.from(allVars)
}
