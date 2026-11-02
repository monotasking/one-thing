import type { ThemeMode } from '@onething/contract/theme'

export interface ThemeShellRoles {
  canvas: string
  inset: string
  card: string
  raised: string
  strip: string
  tabHover: string
  line: string
  ink: string
  ink2: string
  inkWeak: string
  tooltipBg: string
  tooltipFg: string
  shelf?: string
  thumb?: string
  ink3?: string
  line2?: string
  warn?: string
  info?: string
  scrim?: string
  selTint?: string
}

export type ThemeShellRolesByMode = Record<ThemeMode, Partial<ThemeShellRoles>>

const SHELL_ROLE_VAR_MAP: Record<keyof ThemeShellRoles, string> = {
  canvas: '--role-canvas',
  inset: '--role-inset',
  card: '--role-card',
  raised: '--role-raised',
  strip: '--role-strip',
  tabHover: '--role-tab-hover',
  line: '--role-line',
  ink: '--role-ink',
  ink2: '--role-ink-2',
  inkWeak: '--role-ink-weak',
  tooltipBg: '--role-tooltip-bg',
  tooltipFg: '--role-tooltip-fg',
  shelf: '--role-shelf',
  thumb: '--role-thumb',
  ink3: '--role-ink-3',
  line2: '--role-line-2',
  warn: '--role-warn',
  info: '--role-info',
  scrim: '--role-scrim',
  selTint: '--role-sel-tint',
}

const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|transparent)$/

function rolesForMode(roles: Partial<ThemeShellRoles> | ThemeShellRolesByMode, mode: ThemeMode): Partial<ThemeShellRoles> {
  return 'light' in roles && 'dark' in roles ? roles[mode] : roles
}

export function generateShellRoleVariables(source: Partial<ThemeShellRoles> | ThemeShellRolesByMode | undefined, mode: ThemeMode): Record<string, string> {
  if (!source) return {}
  const roles = rolesForMode(source, mode)
  const variables: Record<string, string> = {}
  for (const [role, cssVar] of Object.entries(SHELL_ROLE_VAR_MAP) as Array<[keyof ThemeShellRoles, string]>) {
    const value = roles[role]
    if (typeof value === 'string' && SAFE_COLOR.test(value.trim())) variables[cssVar] = value.trim()
  }
  return variables
}
