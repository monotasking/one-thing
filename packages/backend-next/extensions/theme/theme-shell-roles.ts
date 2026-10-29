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
}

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
}

const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|transparent)$/

export function generateShellRoleVariables(roles?: Partial<ThemeShellRoles>): Record<string, string> {
  if (!roles) return {}
  const variables: Record<string, string> = {}
  for (const [role, cssVar] of Object.entries(SHELL_ROLE_VAR_MAP) as Array<[keyof ThemeShellRoles, string]>) {
    const value = roles[role]
    if (typeof value === 'string' && SAFE_COLOR.test(value.trim())) variables[cssVar] = value.trim()
  }
  return variables
}
