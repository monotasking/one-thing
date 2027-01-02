import { describe, expect, it } from 'vitest'
import type { FoldedSession, FoldedUserMessage } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { TIMER_PROPOSAL_DISMISSED_RECORD } from '@onething/contract/timer'
import { projectedWriterOf } from '../chat-view-types'
import { automationView } from './ext-view-automation'
import { projectFoldedMessage } from './folded-view'

const user = (source: string): FoldedUserMessage => ({
  role: 'user', id: `m-${source}`, seq: 1, time: 1, branchId: 'root', content: 'x', attachments: [], source, origin: { sessionId: 's', messageId: 'm' }, deleted: false,
})
const dismissed = (callId: string) => ({ type: TIMER_PROPOSAL_DISMISSED_RECORD, data: { callId } }) as unknown as SealedSessionRecord
const fold = {
  messages: [
    { role: 'user', id: 'u' },
    { role: 'assistant', id: 'a1', parts: [{ kind: 'text', id: 't' }, { kind: 'tool', id: 'c1' }, { kind: 'tool', id: 'c2' }] },
    { role: 'assistant', id: 'a2', parts: [{ kind: 'tool', id: 'c3' }] },
  ],
} as unknown as FoldedSession

describe('自动化在账本里留下的两样东西', () => {
  it('到点发的那条认得出,别人发的不算', () => {
    expect(projectedWriterOf(projectFoldedMessage(user('ext:timer')))?.kind).toBe('timer')
    expect(projectedWriterOf(projectFoldedMessage(user('user')))).toBeUndefined()
    expect(projectedWriterOf(projectFoldedMessage(user('ext:threads')))?.kind).toBe('parent')
  })

  it('回绝过的卡片挂在摆出它的那条回答上,同一份账本给同一个对象', () => {
    const records = [dismissed('c2')]
    const index = automationView.index(records, fold)
    expect([...index]).toEqual([['a1', { callIds: ['c2'] }]])
    expect(automationView.index(records, fold).get('a1')).toBe(index.get('a1'))
  })
})
