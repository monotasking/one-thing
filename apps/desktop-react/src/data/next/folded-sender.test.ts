import { describe, expect, it } from 'vitest'
import type { FoldedUserMessage } from '@onething/contract/session-fold'
import { projectedSenderOf } from '../chat-view-types'
import { projectFoldedMessage } from './folded-view'

const user = (source: string): FoldedUserMessage => ({
  role: 'user', id: `m-${source}`, seq: 1, time: 1, branchId: 'root', content: 'x', attachments: [], source, origin: { sessionId: 's', messageId: 'm' }, deleted: false,
})

describe('消息是谁写来的', () => {
  it('来源是会话的带上写它的那个会话;用户与扩展的不带', () => {
    expect(projectedSenderOf(projectFoldedMessage(user('session:t1')))).toBe('t1')
    expect(projectedSenderOf(projectFoldedMessage(user('user')))).toBeUndefined()
    expect(projectedSenderOf(projectFoldedMessage(user('ext:threads')))).toBeUndefined()
  })
})
