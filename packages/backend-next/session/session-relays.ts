import type { FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { Logger } from '@onething/backend-next/logging'
import { permissionPostsOf, type NoticeBoard, type NoticePost } from './session-notices.js'

export interface SessionRelaysDeps {
  readonly sessionId: string
  readonly state: () => FoldedSession
  readonly board: NoticeBoard
  readonly log: Logger
}

export class SessionRelays {
  private readonly posting = new Set<Promise<void>>()

  constructor(private readonly deps: SessionRelaysDeps) {}

  onAppended(record: SealedSessionRecord): void {
    if (record.type === 'permission/asked') this.postAll(permissionPostsOf(this.deps.sessionId, this.deps.state(), record.data))
  }

  async settled(): Promise<void> {
    await Promise.all(this.posting)
  }

  private postAll(posts: readonly NoticePost[]): void {
    for (const { to, notice } of posts) {
      const posting: Promise<void> = this.deps.board.postNotice(to, notice)
        .catch((err: unknown) => { this.deps.log.warn('notice relay failed', { sessionId: this.deps.sessionId, to: to.sessionId, kind: notice.kind, err }) })
        .finally(() => { this.posting.delete(posting) })
      this.posting.add(posting)
    }
  }
}
