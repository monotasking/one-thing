import { describe, expect, it } from 'vitest'
import { emptyFold, type FoldedMessage, type FoldedSession } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { heldMessageOf, hopsInto, standingOf } from '../session-hops.js'

const said = (time: number, more: { readonly source?: string; readonly hops?: number; readonly held?: true; readonly queuedFor?: string } = {}): FoldedMessage => ({
  role: 'user', id: `m${time}`, seq: time, time, branchId: ROOT_BRANCH_ID, content: '话', attachments: [], source: 'user', origin: { sessionId: 's', messageId: `m${time}` }, deleted: false, ...more,
})
const session = (...messages: FoldedMessage[]): FoldedSession => ({ ...emptyFold('s'), messages })

describe('这一轮离用户说话隔了几跳', () => {
  it('用户说话是 0;别的会话写来的按记下的算;自己的后台命令结束不改;还排着队的不算', () => {
    expect(standingOf(session(), ROOT_BRANCH_ID).hops).toBe(0)
    expect(standingOf(session(said(1), said(2, { source: 'session:t', hops: 4 })), ROOT_BRANCH_ID).hops).toBe(4)
    expect(standingOf(session(said(1, { source: 'session:t', hops: 4 }), said(2, { source: 'task' })), ROOT_BRANCH_ID).hops).toBe(4)
    expect(standingOf(session(said(1, { hops: 4 }), said(2)), ROOT_BRANCH_ID).hops).toBe(0)
    expect(standingOf(session(said(1, { hops: 4 }), said(2, { queuedFor: 'later' })), ROOT_BRANCH_ID).hops).toBe(4)
  })

  it('用户在对方开工之后说过话:迟到的汇报从 1 重新数', () => {
    const lateThread = standingOf(session(said(5, { hops: 9 })), ROOT_BRANCH_ID)
    expect(hopsInto(lateThread, standingOf(session(said(3)), ROOT_BRANCH_ID))).toBe(10)
    expect(hopsInto(lateThread, standingOf(session(said(7)), ROOT_BRANCH_ID))).toBe(1)
  })

  it('停住的话被后来的话盖过就不算停着', () => {
    const held = said(1, { source: 'session:t', hops: 11, held: true })
    expect(heldMessageOf(session(held), ROOT_BRANCH_ID)?.id).toBe('m1')
    expect(heldMessageOf(session(held, said(2)), ROOT_BRANCH_ID)).toBeNull()
  })
})
