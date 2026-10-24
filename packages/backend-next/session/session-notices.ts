import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import type { NoticeAttachment, NoticeFrom, NoticeKind, PermissionAsked, SessionOrigin } from '@onething/contract/session-records'
import { failureReply, finalTextOf } from '@onething/contract/session-turns'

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

export interface NoticeBoard {
  postNotice(to: NoticeTarget, draft: NoticeDraft): Promise<void>
}

export function replyNoticeId(runId: string): string {
  return `reply-${runId}`
}

export function replyNoticeOf(sessionId: string, run: FoldedAssistantMessage): NoticeDraft | null {
  const text = replyTextOf(run)
  if (text === null) return null
  return { id: replyNoticeId(run.id), kind: 'reply', from: { sessionId, runId: run.id, by: 'core' }, text }
}

export function permissionNoticeOf(sessionId: string, asked: PermissionAsked['data']): NoticeDraft {
  return { kind: 'permission', from: { sessionId, runId: asked.runId, by: 'core' }, text: asked.title, requestId: asked.requestId, effects: asked.effects }
}

export function relayTargetsOf(sessionId: string, origin: SessionOrigin, projectId: string | undefined): NoticeTarget[] {
  return withProjectCopy(origin.sessionId === sessionId ? [] : [origin], origin, projectId)
}

export function fileNoticeTargetsOf(origin: SessionOrigin, projectId: string | undefined): NoticeTarget[] {
  return withProjectCopy([origin], origin, projectId)
}

function withProjectCopy(targets: NoticeTarget[], origin: SessionOrigin, projectId: string | undefined): NoticeTarget[] {
  return projectId === undefined || projectId === origin.sessionId ? targets : [...targets, { sessionId: projectId }]
}

function replyTextOf(run: FoldedAssistantMessage): string | null {
  if (run.status === 'rejected') return failureReply(run.rejectedReason ?? '原因不明')
  if (run.status === 'aborted') return failureReply('被中止了')
  if (run.status === 'failed') return failureReply(run.error?.message ?? '原因不明')
  const text = finalTextOf(run)
  return text.trim().length === 0 ? null : text
}
