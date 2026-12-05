import { describe, expect, it } from 'vitest'
import { collapseSessionPairs, rowIdOfSession } from './list-pairs'
import type { SessionPairEntry } from '../content/session-pairs'
import type { SessionSummary } from './types'

function session(id: string, title: string, at: number, over: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    title,
    kind: 'chat',
    isPinned: false,
    roomId: null,
    projectId: null,
    preview: '',
    digest: null,
    messageCount: null,
    updatedAt: at,
    model: null,
    provider: null,
    agentId: null,
    ...over,
  }
}

const pair = (a: string, b: string): SessionPairEntry => ({
  kind: 'pair',
  ref: { kind: 'pair', key: `session:${a}|session:${b}` },
  refId: `pair:session:${a}|session:${b}`,
  ids: [a, b],
})

describe('collapseSessionPairs —— 旧会话树的合并项', () => {
  it('两条会话折成一条:名字拼接、时间取较新、置顶取任一,第二格从名册里去掉', () => {
    const a = session('a', '会话甲', 10)
    const b = session('b', '会话乙', 30, { isPinned: true, preview: '乙的首句' })
    const out = collapseSessionPairs([a, b], [pair('a', 'b')])
    expect(out.sessions).toHaveLength(1)
    expect(out.sessions[0].id).toBe('a')
    expect(out.sessions[0].title).toBe('会话甲 ⫽ 会话乙')
    expect(out.sessions[0].updatedAt).toBe(30)
    expect(out.sessions[0].isPinned).toBe(true)
    expect(out.sessions[0].preview).toContain('乙的首句')
    expect(out.byRow.get('a')?.other.id).toBe('b')
    expect(out.rowOfSession.get('b')).toBe('a')
  })

  it('不在名册里的成员不折(列表不该凭空消失一条)', () => {
    const out = collapseSessionPairs([session('a', '甲', 10)], [pair('a', 'missing')])
    expect(out.sessions.map((one) => one.id)).toEqual(['a'])
    expect(out.byRow.size).toBe(0)
  })

  it('房间 / 线程不折:它们在树上有父子位置,合成一行会让子行变孤儿', () => {
    const room = session('room', '房间', 10, { kind: 'room' })
    const work = session('work', '派工', 20, { kind: 'work', roomId: 'room' })
    const out = collapseSessionPairs([room, work], [pair('room', 'work')])
    expect(out.sessions.map((one) => one.id)).toEqual(['room', 'work'])
  })

  it('`rowIdOfSession`:分屏里的右格落到左格那一行;别的不动', () => {
    expect(rowIdOfSession('b', [pair('a', 'b')])).toBe('a')
    expect(rowIdOfSession('z', [pair('a', 'b')])).toBe('z')
    expect(rowIdOfSession('', [pair('a', 'b')])).toBeNull()
  })
})
