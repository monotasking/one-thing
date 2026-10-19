import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import type { NoticeAttachment, NoticeFrom, NoticeKind, PermissionAsked } from '@onething/contract/session-records'
import { failureReply, finalTextOf } from '@onething/contract/session-turns'

export const NOTICE_SIGNAL = 'session.notice'

export interface NoticeTarget {
  readonly sessionId: string
  readonly messageId?: string
}

export interface NoticeDraft {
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

export function replyNoticeOf(sessionId: string, run: FoldedAssistantMessage): NoticeDraft | null {
  const text = replyTextOf(run)
  if (text === null) return null
  return { kind: 'reply', from: { sessionId, runId: run.id, by: 'core' }, text }
}

export function permissionNoticeOf(sessionId: string, asked: PermissionAsked['data']): NoticeDraft {
  return { kind: 'permission', from: { sessionId, runId: asked.runId, by: 'core' }, text: asked.title, requestId: asked.requestId, effects: asked.effects }
}

function replyTextOf(run: FoldedAssistantMessage): string | null {
  if (run.status === 'rejected') return failureReply(run.rejectedReason ?? '原因不明')
  if (run.status === 'aborted') return failureReply('被中止了')
  if (run.status === 'failed') return failureReply(run.error?.message ?? '原因不明')
  const text = finalTextOf(run)
  return text.trim().length === 0 ? null : text
}
