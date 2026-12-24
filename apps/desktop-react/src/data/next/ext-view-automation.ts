import type { FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { TIMER_PROPOSAL_DISMISSED_RECORD, type TimerProposalDismissed } from '@onething/contract/timer'
import type { ProjectedDeclinedProposals } from '../chat-view-types'
import type { ExtMessageView } from './ext-views'

const cache = new WeakMap<SealedSessionRecord, ProjectedDeclinedProposals>()

function declinedCalls(records: readonly SealedSessionRecord[]): Map<string, SealedSessionRecord> {
  const calls = new Map<string, SealedSessionRecord>()
  for (const record of records) {
    if (record.type !== TIMER_PROPOSAL_DISMISSED_RECORD) continue
    const { callId } = (record.data ?? {}) as Partial<TimerProposalDismissed>
    if (typeof callId === 'string') calls.set(callId, record)
  }
  return calls
}

export const automationView: ExtMessageView = {
  ext: 'timer',
  field: 'declinedProposals',
  on: 'answer',
  index: (records: readonly SealedSessionRecord[], fold: FoldedSession) => {
    const calls = declinedCalls(records)
    const byAnswer = new Map<string, ProjectedDeclinedProposals>()
    if (calls.size === 0) return byAnswer
    for (const message of fold.messages) {
      if (message.role !== 'assistant') continue
      const callIds = message.parts.flatMap((part) => (part.kind === 'tool' && calls.has(part.id) ? [part.id] : []))
      const last = callIds.at(-1)
      if (last === undefined) continue
      const record = calls.get(last)!
      const hit = cache.get(record)
      const declined = hit && hit.callIds.join() === callIds.join() ? hit : { callIds }
      cache.set(record, declined)
      byAnswer.set(message.id, declined)
    }
    return byAnswer
  },
}
