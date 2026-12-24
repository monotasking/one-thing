import { TIMER_PROPOSE_TOOL } from '@onething/contract/timer'

export function isAutomationProposalCall(call: { readonly toolName?: string; readonly toolId?: string }): boolean {
  return (call.toolName || call.toolId) === TIMER_PROPOSE_TOOL
}
