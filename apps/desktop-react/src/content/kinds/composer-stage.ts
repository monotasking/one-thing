import type { ChatSourceStatus } from '../../data/chat-backend'

export interface ComposerStageFacts {
  readonly sessionId: string
  readonly status: ChatSourceStatus
  readonly hasContent: boolean
  readonly summaryCount: number | null
  readonly justCreated: boolean
}

export function composerStageOf(facts: ComposerStageFacts): boolean {
  if (facts.sessionId === '') return true
  if (facts.status === 'ready') return !facts.hasContent
  if (facts.status === 'loading' || facts.status === 'idle') {
    return !facts.hasContent && (facts.summaryCount === 0 || facts.justCreated)
  }
  return false
}
