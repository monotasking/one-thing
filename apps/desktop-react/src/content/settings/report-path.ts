import type { TFn } from '../../i18n'
import type { LocalPathOutcome } from '../../platform/host'
import { notify } from '../../services/notify'

export async function reportPath(outcome: Promise<LocalPathOutcome>, source: string, t: TFn): Promise<void> {
  const done = await outcome
  if (done.ok || done.reason === 'unsupported') return
  notify({ level: 'error', source, title: t('agentRules.openFailed'), detail: done.error })
}
