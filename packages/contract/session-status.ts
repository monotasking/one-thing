import { onBranchChain } from './session-branch.js'
import type { FoldedAssistantMessage, FoldedSession } from './session-fold.js'
import type { RunOutcome } from './session-records.js'
import type { SessionStatus } from './session.js'

export function streamingAssistantsOf(fold: FoldedSession): FoldedAssistantMessage[] {
  const last = new Map<string, FoldedAssistantMessage>()
  for (const message of fold.messages) if (message.role === 'assistant') last.set(message.branchId, message)
  return [...last.values()].filter((message) => message.status === 'streaming')
}

export function runningBranchesOf(fold: FoldedSession): string[] {
  return streamingAssistantsOf(fold).map((message) => message.branchId)
}

export function sessionStatusOf(fold: FoldedSession): SessionStatus {
  const runningBranches = runningBranchesOf(fold)
  return {
    running: runningBranches.length > 0, runningBranches,
    pendingPermissions: fold.permissions.filter((permission) => permission.decision === null).length,
    lastRunOutcome: lastRunOutcomeOf(fold),
  }
}

function lastRunOutcomeOf(fold: FoldedSession): RunOutcome | null {
  const onCurrent = onBranchChain(fold, fold.currentBranchId)
  for (let i = fold.messages.length - 1; i >= 0; i--) {
    const message = fold.messages[i]
    if (message.role !== 'assistant' || !onCurrent(message)) continue
    if (message.status === 'completed' || message.status === 'failed' || message.status === 'aborted') return message.status
  }
  return null
}
