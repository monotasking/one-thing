import type { ProjectedMessage } from '../data/chat-view-types'
import { isAutomationProposalCall } from '../data/next/proposal-call-next'

export interface AutomationProposal {
  readonly callId: string
  readonly text: string
  readonly cron: string
}

const NONE: readonly AutomationProposal[] = []

export function proposalsOf(message: Pick<ProjectedMessage, 'toolCalls'>): readonly AutomationProposal[] {
  const calls = message.toolCalls?.filter((call) => isAutomationProposalCall(call) && call.status === 'completed')
  if (!calls || calls.length === 0) return NONE
  return calls.flatMap((call) => {
    const { text, cron } = (call.arguments ?? {}) as { text?: unknown; cron?: unknown }
    return typeof text === 'string' && typeof cron === 'string' ? [{ callId: call.id, text, cron }] : []
  })
}
