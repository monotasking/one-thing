import type { ExtensionTexts } from '@onething/backend-next/extension'

export const SESSION_WAKE_TEXT_FILE = 'session/session-wake.md'

export interface WakeCall {
  readonly number: number
  readonly label: string
  readonly ending: string | null
}

export function wakeText(texts: ExtensionTexts, calls: readonly WakeCall[]): string {
  return calls.map((call) => texts.section(SESSION_WAKE_TEXT_FILE, call.ending === null ? 'call-ended-silent' : 'call-ended', { name: call.number, label: call.label, ending: call.ending ?? '' })).join('\n')
}
