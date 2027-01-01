import { describe, expect, it } from 'vitest'
import type { SessionStatus } from '@onething/contract/session'
import type { SidebarCard } from '../data/sessions-sidebar'
import { FAILED_WINDOW_MS, attentionItems } from './attention-model'

/** 「需要你」卡片列哪几条(2026-12-25 卡片分层)。纯函数。 */

const NOW = new Date(2026, 11, 25, 16, 0).getTime()
const HOUR = 60 * 60 * 1000

function card(id: string, patch: Partial<SidebarCard> = {}): SidebarCard {
  return {
    id,
    kind: 'coding',
    spaceId: 'default',
    title: id,
    workdir: '/w',
    parentId: null,
    ordinal: null,
    pinned: false,
    archived: false,
    channel: false,
    createdAt: NOW - 10 * HOUR,
    updatedAt: NOW - HOUR,
    lastUserMessageAt: NOW - HOUR,
    lastSeq: 1,
    ...patch,
  }
}

function status(patch: Partial<SessionStatus> = {}): SessionStatus {
  return { running: false, runningBranches: [], pendingPermissions: 0, lastRunOutcome: null, ...patch }
}

const CODING = new Set<SidebarCard['kind']>(['coding', 'project'])
const opts = { spaceId: 'default', kinds: CODING, now: NOW }

describe('attentionItems', () => {
  it('三档按「等你 → 失败 → 在跑」排,同档新的在前;安静的、中止的不进卡片', () => {
    const cards = [
      card('run', { lastUserMessageAt: NOW - 1 * HOUR }),
      card('ask-old', { lastUserMessageAt: NOW - 5 * HOUR }),
      card('ask-new', { lastUserMessageAt: NOW - 2 * HOUR }),
      card('fail', { lastUserMessageAt: NOW - 3 * HOUR }),
      card('quiet'),
      card('stopped'),
    ]
    const byId = {
      run: status({ running: true }),
      'ask-old': status({ pendingPermissions: 1 }),
      'ask-new': status({ pendingPermissions: 2, running: true }),
      fail: status({ lastRunOutcome: 'failed' }),
      quiet: status({ lastRunOutcome: 'completed' }),
      stopped: status({ lastRunOutcome: 'aborted' }),
    }
    expect(attentionItems(cards, byId, opts).map((item) => [item.sessionId, item.kind])).toEqual([
      ['ask-new', 'permission'],
      ['ask-old', 'permission'],
      ['fail', 'failed'],
      ['run', 'running'],
    ])
  })

  it('失败只列最近一天之内的 —— 三周前的失败不该永远顶在卡片上', () => {
    const cards = [
      card('recent', { lastUserMessageAt: NOW - FAILED_WINDOW_MS + HOUR }),
      card('stale', { lastUserMessageAt: NOW - FAILED_WINDOW_MS - HOUR }),
    ]
    const byId = { recent: status({ lastRunOutcome: 'failed' }), stale: status({ lastRunOutcome: 'failed' }) }
    expect(attentionItems(cards, byId, opts).map((item) => item.sessionId)).toEqual(['recent'])
  })

  it('只看这个空间、这一种模式;归档的不算', () => {
    const cards = [
      card('here'),
      card('other-space', { spaceId: 'work' }),
      card('chat', { kind: 'chat' }),
      card('archived', { archived: true }),
    ]
    const ask = status({ pendingPermissions: 1 })
    const byId = { here: ask, 'other-space': ask, chat: ask, archived: ask }
    expect(attentionItems(cards, byId, opts).map((item) => item.sessionId)).toEqual(['here'])
  })

  it('没有状态的会话(还没查到)不进卡片', () => {
    expect(attentionItems([card('unknown')], {}, opts)).toEqual([])
  })
})
