import type { SessionCard } from '@onething/contract/session'
import { describe, expect, it } from 'vitest'
import { sessionBelongsToSpace } from '../../expose/projection'
import { cardToSummary } from './card-summary'

/** 新后端的会话卡片 → 旧树认的列表事实(S4-b 笔 2「借旧列表」)。 */

function card(patch: Partial<SessionCard> = {}): SessionCard {
  return {
    id: 's1',
    kind: 'chat',
    spaceId: 'default',
    title: '一条会话',
    workdir: null,
    parentSessionId: null,
    ordinal: null,
    channel: null,
    providerId: 'fake',
    modelId: 'fake-1',
    pinned: false,
    archived: false,
    deleted: false,
    createdAt: 100,
    updatedAt: 200,
    lastSeq: 9,
    ...patch,
  }
}

describe('cardToSummary', () => {
  it('逐格:标题、置顶、时间、模型照搬;预览 / 摘要 / 消息数诚实地空;形态恒 chat', () => {
    expect(cardToSummary(card({ pinned: true }))).toEqual({
      id: 's1',
      title: '一条会话',
      kind: 'chat',
      isPinned: true,
      roomId: null,
      projectId: null,
      preview: '',
      digest: null,
      messageCount: null,
      updatedAt: 200,
      model: 'fake-1',
      provider: 'fake',
      agentId: null,
      workspaceId: 'default',
    })
  })

  it('spaceId 进壳判空间的那一格:sessionBelongsToSpace 判得出', () => {
    const summary = cardToSummary(card({ spaceId: 'work' }))
    expect(summary.workspaceId).toBe('work')
    expect(sessionBelongsToSpace(summary, 'work')).toBe(true)
    expect(sessionBelongsToSpace(summary, 'default')).toBe(false)
    expect(sessionBelongsToSpace(cardToSummary(card()), 'default')).toBe(true)
  })

  it('编程会话的工作目录归一成项目(去尾斜杠);线程不挂到项目行下', () => {
    const summary = cardToSummary(card({ kind: 'coding', workdir: '/work/repo/', parentSessionId: 'p1', ordinal: 2 }))
    expect(summary).toMatchObject({ kind: 'chat', projectId: '/work/repo', roomId: null })
  })

  it('没有标题给空串(不编名字);没有更新时间退到建立时间,都没有是 0', () => {
    expect(cardToSummary(card({ title: null })).title).toBe('')
    expect(cardToSummary(card({ updatedAt: null })).updatedAt).toBe(100)
    expect(cardToSummary(card({ updatedAt: null, createdAt: null })).updatedAt).toBe(0)
  })
})
