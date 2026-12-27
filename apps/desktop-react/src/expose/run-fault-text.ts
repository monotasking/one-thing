import type { RunFaultKind } from '../data/run-fault'
import type { MessageKey, TFn } from '../i18n'

const TITLE: Readonly<Record<RunFaultKind, MessageKey>> = {
  quota: 'runFault.quota',
  balance: 'runFault.balance',
  network: 'runFault.network',
  key: 'runFault.key',
  context: 'runFault.context',
  model: 'runFault.model',
  refused: 'runFault.refused',
  busy: 'runFault.busy',
  interrupted: 'runFault.interrupted',
  other: 'runFault.other',
}

export const runFaultTitle = (kind: RunFaultKind, t: TFn): string => t(TITLE[kind])

export function clockText(at: number, now: number): string {
  const when = new Date(at)
  const time = `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
  return when.toDateString() === new Date(now).toDateString() ? time : `${when.getMonth() + 1}/${when.getDate()} ${time}`
}
