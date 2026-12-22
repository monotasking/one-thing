import type { FoldedAssistantMessage, FoldedSession } from '@onething/contract/session-fold'
import type { NoticeAttachment, NoticeFrom, NoticeKind, PermissionAsked, SessionOrigin } from '@onething/contract/session-records'

export const NOTICE_SIGNAL = 'session.notice'

export interface NoticeTarget {
  readonly sessionId: string
  readonly messageId?: string
}

export interface NoticeDraft {
  readonly id?: string
  readonly kind: NoticeKind
  readonly from: Omit<NoticeFrom, 'title'>
  readonly text: string
  readonly requestId?: string
  readonly effects?: readonly string[]
  readonly attachments?: readonly NoticeAttachment[]
}

export interface NoticePost {
  readonly to: NoticeTarget
  readonly notice: NoticeDraft
}

export interface NoticeBoard {
  postNotice(to: NoticeTarget, draft: NoticeDraft): Promise<void>
}

export function permissionPostsOf(sessionId: string, state: FoldedSession, asked: PermissionAsked['data']): readonly NoticePost[] {
  const run = assistantOf(state, asked.runId)
  if (run === null) return []
  return postsTo(copiesOf(sessionId, state, run.origin), { kind: 'permission', from: { sessionId, runId: asked.runId, by: 'core' }, text: asked.title, requestId: asked.requestId, effects: asked.effects })
}

function postsTo(targets: readonly NoticeTarget[], notice: NoticeDraft): readonly NoticePost[] {
  return targets.map((to) => ({ to, notice }))
}

function copiesOf(sessionId: string, state: FoldedSession, origin: SessionOrigin): NoticeTarget[] {
  return withProjectCopy(origin.sessionId === sessionId ? [] : [origin], origin, state.meta.parentSessionId)
}

function withProjectCopy(targets: NoticeTarget[], origin: SessionOrigin, projectId: string | undefined): NoticeTarget[] {
  return projectId === undefined || projectId === origin.sessionId ? targets : [...targets, { sessionId: projectId }]
}

function assistantOf(state: FoldedSession, runId: string): FoldedAssistantMessage | null {
  return state.messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant' && m.id === runId) ?? null
}
