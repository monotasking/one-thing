import type { MessageKey, TFn } from '../../i18n'

const LABELS: Readonly<Record<string, MessageKey>> = {
  notifications: 'browser.perm.notifications',
  geolocation: 'browser.perm.geolocation',
  media: 'browser.perm.media',
  'clipboard-read': 'browser.perm.clipboardRead',
  midi: 'browser.perm.midi',
  pointerLock: 'browser.perm.pointerLock',
}

export function webPermissionLabelKey(permission: string): MessageKey | null {
  return LABELS[permission] ?? null
}

export function webPermissionLabel(t: TFn, permission: string): string {
  const key = webPermissionLabelKey(permission)
  return key ? t(key) : t('browser.perm.unknown')
}
