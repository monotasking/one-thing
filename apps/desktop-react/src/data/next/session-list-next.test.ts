import type { SealedSessionRecord } from '@onething/contract/session-records'
import { describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '../../expose/types'
import type { SessionsPushTarget } from '../sessions-backend'
import { judgeRecord } from './session-list-next'

/** 新后端列表的推送判据(S4-b 笔 2):删了摘、不认识或卡片变了整表重拉、一轮首尾抬时间。 */

function summary(id: string, updatedAt = 100): SessionSummary {
  return {
    id, title: id, kind: 'chat', isPinned: false, roomId: null, projectId: null, preview: '', digest: null,
    messageCount: null, updatedAt, model: null, provider: null, agentId: null, workspaceId: 'default',
  }
}

function target(ledger: SessionSummary[]) {
  let current = ledger
  const t: SessionsPushTarget = {
    ledger: () => current,
    scheduleRefresh: vi.fn(),
    patchLedger: vi.fn((next) => {
      current = [...next(current)]
    }),
    invalidateMessages: vi.fn(),
    invalidateMarkers: vi.fn(),
    invalidateChapters: vi.fn(),
    removeSessions: vi.fn(),
  }
  return { t, now: () => current }
}

const rec = (type: string, time = 500): SealedSessionRecord => ({ seq: 1, time, type, data: {} }) as SealedSessionRecord

describe('judgeRecord', () => {
  it('session/deleted → removeSessions(那一条),不重拉', () => {
    const { t } = target([summary('a')])
    judgeRecord(t, 'a', rec('session/deleted'))
    expect(t.removeSessions).toHaveBeenCalledWith(new Set(['a']))
    expect(t.scheduleRefresh).not.toHaveBeenCalled()
  })

  it('全库账上没有这条会话 → 整表重拉(有人新建了)', () => {
    const { t } = target([summary('a')])
    judgeRecord(t, 'b', rec('message/user'))
    expect(t.scheduleRefresh).toHaveBeenCalledTimes(1)
  })

  it('建 / 改名 / 置顶这类改卡片的记录 → 整表重拉', () => {
    for (const type of ['session/created', 'session/renamed', 'session/pinned']) {
      const { t } = target([summary('a')])
      judgeRecord(t, 'a', rec(type))
      expect(t.scheduleRefresh).toHaveBeenCalledTimes(1)
    }
  })

  it('一轮的开头与收场把时间抬到记录时刻;抬不动就原样返回', () => {
    const { t, now } = target([summary('a', 100), summary('b', 100)])
    judgeRecord(t, 'a', rec('message/user', 900))
    expect(now().find((s) => s.id === 'a')?.updatedAt).toBe(900)
    expect(now().find((s) => s.id === 'b')?.updatedAt).toBe(100)
    const before = now()
    judgeRecord(t, 'a', rec('run/end', 800))
    expect(now()).toEqual(before)
    expect(t.scheduleRefresh).not.toHaveBeenCalled()
  })

  it('其余记录(在飞的请求、块落账)不管', () => {
    const { t } = target([summary('a')])
    judgeRecord(t, 'a', rec('part/end'))
    expect(t.scheduleRefresh).not.toHaveBeenCalled()
    expect(t.patchLedger).not.toHaveBeenCalled()
    expect(t.removeSessions).not.toHaveBeenCalled()
  })
})
