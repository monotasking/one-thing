import { platformOf } from '../../keymap/platform'
import type { Combo, KeymapPlatform } from '../../keymap/types'


export const TERMINAL_COURTESY_LETTERS: readonly string[] = ['e', 'w', 't', 'n']

export function terminalClaims(platform: KeymapPlatform): readonly Combo[] {
  if (platform === 'mac') return []
  return TERMINAL_COURTESY_LETTERS.map((letter) => ({ ctrl: true, key: letter }))
}

export const TERMINAL_CLAIMS: readonly Combo[] = terminalClaims(
  platformOf(typeof navigator === 'undefined' ? '' : navigator.userAgent),
)

export function appAlreadyTookKey(event: { defaultPrevented: boolean }): boolean {
  return event.defaultPrevented
}
