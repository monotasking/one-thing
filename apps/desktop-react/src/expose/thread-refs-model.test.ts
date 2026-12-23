import { describe, expect, it } from 'vitest'
import type { SidebarThreadRow } from '../data/sessions-sidebar'
import type { MessageRef } from '../content/message-refs'
import { requestShown, threadRefCounts, threadRefItems, threadRefLayout, type ThreadRefItem, type ThreadRefStatus } from './thread-refs-model'

const row = (id: string, ordinal: number, status: SidebarThreadRow['status']): SidebarThreadRow =>
  ({ id, ordinal, title: id, status, doing: null, wants: null, reason: null, summary: null, since: null })
const item = (ordinal: number, status: Exclude<ThreadRefStatus, 'opening' | 'unknown'>): ThreadRefItem =>
  ({ key: `k${ordinal}`, status, title: null, ordinal, row: row(`k${ordinal}`, ordinal, status) })
const many = (count: number, status: Exclude<ThreadRefStatus, 'opening' | 'unknown'>) => Array.from({ length: count }, (_, index) => item(index + 1, status))
const keys = (items: readonly ThreadRefItem[]) => items.map((one) => one.key)
const open = (id: string, patch: Record<string, unknown>): MessageRef =>
  ({ key: id, call: { id, toolId: 'thread_open', toolName: 'thread_open', arguments: { title: '补测试' }, timestamp: 1, ...patch } }) as unknown as MessageRef
const done = (ordinal: number) => open(`c${ordinal}`, { status: 'completed', result: { output: `线程 #T${ordinal} 已开` } })

describe('threadRefItems', () => {
  it('按开的先后排,状态怎么变都不挪', () => {
    const order = (...statuses: SidebarThreadRow['status'][]) => {
      const rows = new Map(statuses.map((status, index) => [`s${index + 1}`, row(`s${index + 1}`, index + 1, status)]))
      return threadRefItems([done(3), done(1), done(2)], rows, false).map((one) => one.row?.id)
    }
    expect(order('completed', 'running', 'blocked')).toEqual(['s1', 's2', 's3'])
    expect(order('failed', 'completed', 'waiting-approval')).toEqual(['s1', 's2', 's3'])
  })

  it('正在开的接在最后', () => {
    const items = threadRefItems([open('c9', { status: 'executing' }), done(1)], new Map([['a', row('a', 1, 'running')]]), true)
    expect(items.map((one) => one.status)).toEqual(['running', 'opening'])
  })

  it('看板还没给短号时,用开它那次回执里的短号', () => {
    const rows = new Map([['a', row('a', 1, 'running')], ['b', row('b', 0, 'running')]])
    const second = open('c2', { status: 'completed', result: { output: '线程 #T2 已开(会话 id b)' } })
    expect(threadRefItems([second, done(1)], rows, false).map((one) => one.row?.id)).toEqual(['a', 'b'])
  })

  it('还没建好是「正在开」;看板没到时先写标题;线程删了就不画', () => {
    expect(threadRefItems([open('c1', { status: 'executing' })], new Map(), true)[0]).toMatchObject({ status: 'opening', title: '补测试' })
    expect(threadRefItems([done(1)], undefined, false)[0]).toMatchObject({ status: 'unknown', title: '补测试' })
    expect(threadRefItems([done(1)], new Map(), false)).toEqual([])
  })
})

describe('requestShown', () => {
  it('缺省展开最靠上的那个', () => {
    expect(requestShown([item(1, 'running'), item(2, 'failed'), item(3, 'waiting-approval')], null)).toBe('k2')
    expect(requestShown(many(3, 'running'), null)).toBeNull()
  })

  it('已经展开的不会被更靠上的抢走', () => {
    expect(requestShown([item(1, 'waiting-approval'), item(2, 'failed')], 'k2')).toBe('k2')
  })

  it('答完接着往下找,到底了回到上面', () => {
    expect(requestShown([item(1, 'blocked'), item(2, 'running'), item(3, 'failed')], 'k2')).toBe('k3')
    expect(requestShown([item(1, 'blocked'), item(2, 'running'), item(3, 'running')], 'k3')).toBe('k1')
    expect(requestShown([item(1, 'blocked')], 'k7')).toBe('k1')
  })
})

describe('threadRefLayout', () => {
  it('四个以内一行一个,没有队伍', () => {
    expect(threadRefLayout(many(4, 'completed'), false)).toMatchObject({ squad: [], unseen: 0, rows: { length: 4 } })
  })

  it('五个起站成队伍,下面只留等你处理的', () => {
    const items = [item(1, 'completed'), item(2, 'running'), item(3, 'failed'), item(4, 'idle'), item(5, 'waiting-approval')]
    const layout = threadRefLayout(items, false)
    expect(keys(layout.squad)).toEqual(['k1', 'k2', 'k3', 'k4', 'k5'])
    expect(keys(layout.rows)).toEqual(['k3', 'k5'])
    expect(keys(threadRefLayout(items, true).rows)).toEqual(['k1', 'k2', 'k3', 'k4', 'k5'])
  })

  it('一百个:队伍只站前八个,排在后面的请求照样列出来', () => {
    const items = [...many(99, 'completed'), item(100, 'blocked')]
    const layout = threadRefLayout(items, false)
    expect(layout.squad).toHaveLength(8)
    expect(layout.unseen).toBe(92)
    expect(keys(layout.rows)).toEqual(['k100'])
  })
})

describe('threadRefCounts', () => {
  it('四类各数各的', () => {
    expect(threadRefCounts([item(1, 'blocked'), item(2, 'running'), item(3, 'completed'), item(4, 'completed'), item(5, 'idle')]))
      .toEqual({ total: 5, needs: 1, moving: 1, idle: 1, completed: 2 })
  })
})
