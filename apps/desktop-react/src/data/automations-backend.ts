import type { Mutation, Query } from './kernel'

export interface AutomationProposalRef {
  readonly sessionId: string
  readonly callId: string
}

export interface AutomationView {
  readonly sessionId: string
  readonly text: string
  readonly cron: string
  readonly timezone: string | null
  readonly nextAt: number | null
  readonly missedAt: number | null
  readonly paused: boolean
  readonly problem: string | null
  readonly proposal: AutomationProposalRef | null
}

export interface AutomationDraft {
  readonly spaceId: string
  readonly text: string
  readonly cron: string
  readonly sessionId?: string
  readonly workdir?: string
  readonly settings?: Readonly<Record<string, unknown>>
  readonly proposal?: AutomationProposalRef
}

export interface AutomationChange {
  readonly sessionId: string
  readonly text?: string
  readonly cron?: string
  readonly paused?: boolean
}

export const NEW_AUTOMATION_KEY = 'new'

export const proposalKey = (proposal: AutomationProposalRef) => `${proposal.sessionId}\u0000${proposal.callId}`

export function createKeyOf(draft: Pick<AutomationDraft, 'proposal' | 'sessionId'>): string {
  return draft.proposal ? proposalKey(draft.proposal) : (draft.sessionId ?? NEW_AUTOMATION_KEY)
}

export interface AutomationsBackend {
  list(spaceId: string): Query<readonly AutomationView[]>
  readonly create: Mutation<AutomationDraft, AutomationView>
  readonly update: Mutation<AutomationChange, AutomationView>
  readonly remove: Mutation<{ readonly sessionId: string }, void>
  readonly runNow: Mutation<{ readonly sessionId: string }, void>
  readonly dismiss: Mutation<AutomationProposalRef, void>
}
