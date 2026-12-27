import { describe, expect, it } from 'vitest'
import type { SidebarThreadRow } from '../data/sessions-sidebar'
import type { MessageRef } from '../content/message-refs'
import type { ProjectedMessage } from '../data/chat-view-types'
import { closedKeyOf, isClosable, isClosed, threadRefCounts, threadRefItems, threadRefLayout, type ThreadRefItem, type ThreadRefStatus } from './thread-refs-model'

const row = (id: string, ordinal: number, status: SidebarThreadRow['status']): SidebarThreadRow =>
  ({ id, ordinal, title: id, status, doing: null, wants: null, reason: null, summary: null, since: null })
const item = (ordinal: number, status: Exclude<ThreadRefStatus, 'opening' | 'unopened' | 'unknown'>): ThreadRefItem =>
  ({ key: `k${ordinal}`, status, title: null, ordinal, row: row(`k${ordinal}`, ordinal, status), model: null, reply: null, unopened: null, reopening: false })
const many = (count: number, status: Exclude<ThreadRefStatus, 'opening' | 'unopened' | 'unknown'>) => Array.from({ length: count }, (_, index) => item(index + 1, status))
const keys = (items: readonly ThreadRefItem[]) => items.map((one) => one.key)
const open = (id: string, patch: Record<string, unknown>): MessageRef =>
  ({ key: id, call: { id, toolId: 'thread_open', toolName: 'thread_open', arguments: { title: '补测试' }, timestamp: 1, ...patch } }) as unknown as MessageRef
const done = (ordinal: number) => open(`c${ordinal}`, { status: 'completed', result: { output: `线程 #T${ordinal} 已开` } })

describe('threadRefItems', () => {
  const failed = (id: string, title: string, at: number) =>
    open(id, { status: 'failed', error: '没有叫「sonnet」的模型,线程没开。能用的有:\n- a/b', arguments: { title }, timestamp: at, endTime: at + 5 })

  it('按开的先后排,状态怎么变都不挪', () => {
    const order = (...statuses: SidebarThreadRow['status'][]) => {
      const rows = new Map(statuses.map((status, index) => [`s${index + 1}`, row(`s${index + 1}`, index + 1, status)]))
      return threadRefItems([done(1), done(2), done(3)], rows, false).map((one) => one.row?.id)
    }
    expect(order('completed', 'running', 'blocked')).toEqual(['s1', 's2', 's3'])
    expect(order('failed', 'completed', 'waiting-approval')).toEqual(['s1', 's2', 's3'])
  })

  it('没开成:卡还在,写着原因', () => {
    expect(threadRefItems([failed('c1', 'A', 10)], new Map(), true)).toMatchObject([{ key: 'c1', status: 'unopened', unopened: { why: 'failed', reason: '没有叫「sonnet」的模型' } }])
    expect(threadRefItems([failed('c1', 'A', 10)], new Map(), false)).toHaveLength(1)
  })

  it('没开成又重开:从头到尾是同一张卡', () => {
    const first = failed('c1', 'A', 10)
    const typing = open('c2', { status: 'input-streaming', arguments: {}, streamingArgs: '', timestamp: 1 })
    const again = open('c2', { status: 'completed', arguments: { title: 'A' }, result: { output: '线程 #T1 已开' }, timestamp: 20 })
    const shown = (...refs: MessageRef[]) => threadRefItems(refs, new Map([['s1', row('s1', 1, 'running')]]), true).map(({ key, status, title }) => [key, status, title])
    expect(shown(first)).toEqual([['c1', 'unopened', 'A']])
    expect(shown(first, typing)).toEqual([['c1', 'opening', 'A']])
    expect(shown(first, again)).toEqual([['c1', 'running', 's1']])
  })

  it('两个都没开成再重开:各回各的卡;同时开的不算重开', () => {
    const retried = (id: string, title: string, ordinal: number) => open(id, { status: 'completed', arguments: { title }, result: { output: `线程 #T${ordinal} 已开` }, timestamp: 20 })
    const rows = new Map([['s1', row('s1', 1, 'running')], ['s2', row('s2', 2, 'running')]])
    expect(threadRefItems([failed('a', 'A', 10), failed('b', 'B', 10), retried('b2', 'B', 1), retried('a2', 'A', 2)], rows, true).map(({ key, row: at }) => [key, at?.id])).toEqual([['a', 's2'], ['b', 's1']])
    const together = open('c2', { status: 'completed', arguments: { title: 'B' }, result: { output: '线程 #T1 已开' }, timestamp: 10 })
    expect(threadRefItems([failed('a', 'A', 10), together], rows, true).map((one) => one.status)).toEqual(['unopened', 'running'])
  })

  it('回话写在自己那张卡上;睡着又有回话就是做完了', () => {
    const reply = { id: 'm9', role: 'user', content: '[#T1「A」做完了;下面是它最后的回复]\n好了', timestamp: 1 } as unknown as ProjectedMessage
    const rows = new Map([['s1', row('s1', 1, 'idle')]])
    expect(threadRefItems([done(1)], rows, false, new Map([['T1', reply]]))[0]).toMatchObject({ status: 'completed', reply })
    expect(threadRefItems([done(1)], rows, false)[0]).toMatchObject({ status: 'idle', reply: null })
    expect(threadRefItems([done(1)], new Map(), false, new Map([['T1', reply]]))[0]).toMatchObject({ status: 'completed', row: null })
  })

  it('看板还没给短号时,用开它那次回执里的短号', () => {
    const rows = new Map([['a', row('a', 1, 'running')], ['b', row('b', 0, 'running')]])
    const second = open('c2', { status: 'completed', result: { output: '线程 #T2 已开(会话 id b)' } })
    expect(threadRefItems([done(1), second], rows, false).map((one) => one.row?.id)).toEqual(['a', 'b'])
  })

  it('还没建好是「正在开」;看板没到时先写标题;线程删了就不画', () => {
    expect(threadRefItems([open('c1', { status: 'executing' })], new Map(), true)[0]).toMatchObject({ status: 'opening', title: '补测试' })
    expect(threadRefItems([done(1)], undefined, false)[0]).toMatchObject({ status: 'unknown', title: '补测试' })
    expect(threadRefItems([done(1)], new Map(), false)).toEqual([])
  })
})

describe('关掉一张卡', () => {
  const stopped = (runId: string): ThreadRefItem => {
    const one = item(1, 'failed')
    return { ...one, row: { ...row('k1', 1, 'failed'), ending: { outcome: 'failed', runId, fault: null } } }
  }

  it('只有停下的、没开成的关得掉', () => {
    expect(['failed', 'idle'].map((status) => isClosable(item(1, status as 'failed' | 'idle')))).toEqual([true, true])
    expect(['running', 'completed', 'waiting-approval', 'blocked'].map((status) => isClosable(item(1, status as 'running')))).toEqual([false, false, false, false])
  })

  it('关的是这一次停下:再跑起来、再停下,卡都会回来', () => {
    const closed = [closedKeyOf(stopped('r1'))]
    expect(isClosed(stopped('r1'), closed)).toBe(true)
    expect(isClosed(item(1, 'running'), closed)).toBe(false)
    expect(isClosed(stopped('r2'), closed)).toBe(false)
  })

  it('后端重启后不知道上一轮怎么收场:关过的照旧关着', () => {
    expect(isClosed(item(1, 'idle'), [closedKeyOf(stopped('r1'))])).toBe(true)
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
