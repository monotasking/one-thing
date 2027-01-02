import { describe, expect, it } from 'vitest'
import type { FoldedUserMessage } from '@onething/contract/session-fold'
import { projectedSenderOf, projectedWriterOf, saidOnWechat } from '../chat-view-types'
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
  it('机器写的都有来路;微信、继续、自己打的字算用户说的', () => {
    const kindOf = (source: string) => projectedWriterOf(projectFoldedMessage(user(source)))?.kind
    expect(['session:t1', 'task', 'ext:timer', 'ext:threads', 'ext:my-tool'].map(kindOf)).toEqual(['session', 'task', 'timer', 'parent', 'extension'])
    expect(['user', 'ext:wechat', 'ext:run-resume', 'job:1'].map(kindOf)).toEqual([undefined, undefined, undefined, undefined])
    expect(saidOnWechat(projectFoldedMessage(user('ext:wechat')))).toBe(true)
  })
})
