import type { MessageKey, TFn } from '../../i18n'

const EFFECT_KEYS: Record<string, MessageKey> = {
  read: 'permission.effect.read',
  file_edit: 'permission.effect.file_edit',
  file_write: 'permission.effect.file_write',
  file_destructive_edit: 'permission.effect.file_destructive_edit',
  bash: 'permission.effect.bash',
  mcp: 'permission.effect.mcp',
  external_directory: 'permission.effect.external_directory',
  sensitive_file_read: 'permission.effect.sensitive_file_read',
  capability_change: 'permission.effect.capability_change',
  net_fetch: 'permission.effect.net_fetch',
  user_ask: 'permission.effect.user_ask',
  session_message: 'permission.effect.session_message',
  session_spawn: 'permission.effect.session_spawn',
  session_destructive: 'permission.effect.session_destructive',
  plugin_exec: 'permission.effect.plugin_exec',
  'external-agent': 'permission.effect.external-agent',
  ui_change: 'permission.effect.ui_change',
  browser_navigate: 'permission.effect.browser_navigate',
  browser_speak: 'permission.effect.browser_speak',
  mcp_consent: 'permission.effect.mcp_consent',
  extension_enable: 'permission.effect.extension_enable',
  computer_view: 'permission.effect.computer_view',
  computer_act: 'permission.effect.computer_act',
  computer_consequential: 'permission.effect.computer_consequential',
  computer_foreground: 'permission.effect.computer_foreground',
}

export function effectLabel(t: TFn, type: string): string {
  const key = EFFECT_KEYS[type]
  return key ? t(key) : type
}

export function resourceLine(pattern: string | string[] | undefined): string {
  if (pattern === undefined) return ''
  return Array.isArray(pattern) ? pattern.join(' · ') : pattern
}
