import { describe, expect, it } from 'vitest'
import type { SidebarThreadRow } from '../data/sessions-sidebar'
import type { MessageRef } from '../content/message-refs'
import { threadRefHead, threadRefItems, threadRefLayout, type ThreadRefItem, type ThreadRefSection, type ThreadRefStatus } from './thread-refs-model'

const item = (status: ThreadRefStatus, ordinal: number): ThreadRefItem => ({ key: `k${ordinal}`, status, title: null, ordinal, row: null })
const many = (status: ThreadRefStatus, count: number, from = 1) => Array.from({ length: count }, (_, index) => item(status, from + index))
const shape = (items: ThreadRefItem[], open: boolean, ...expanded: ThreadRefSection[]) =>
  threadRefLayout(items, open, new Set(expanded)).entries.map((entry) => (entry.kind === 'section' ? `${entry.section} ${entry.count} ${entry.toggle}` : entry.item.key))
const word = (items: ThreadRefItem[]) => threadRefHead(threadRefLayout(items, false, new Set()).counts)

const row = (id: string, ordinal: number, status: SidebarThreadRow['status']): SidebarThreadRow =>
  ({ id, ordinal, title: id, status, doing: null, wants: null, reason: null, summary: null, since: null })
const open = (id: string, patch: Record<string, unknown>): MessageRef =>
  ({ key: id, call: { id, toolId: 'thread_open', toolName: 'thread_open', arguments: { title: '补测试' }, timestamp: 1, ...patch } }) as unknown as MessageRef

describe('threadRefItems', () => {
  const done = (ordinal: number) => open(`c${ordinal}`, { status: 'completed', result: { output: `线程 #T${ordinal} 已开` } })

  it('要你处理的在前,同档按短号', () => {
    const rows = new Map([['a', row('a', 1, 'completed')], ['b', row('b', 2, 'running')], ['c', row('c', 3, 'blocked')]])
    expect(threadRefItems([done(1), done(2), done(3)], rows, false).map((one) => one.row?.id)).toEqual(['c', 'b', 'a'])
  })

  it('还没建好是「正在开」;看板没到时先写标题;线程删了就不画', () => {
    expect(threadRefItems([open('c1', { status: 'executing' })], new Map(), true)[0]).toMatchObject({ status: 'opening', title: '补测试' })
    expect(threadRefItems([done(1)], undefined, false)[0]).toMatchObject({ status: 'unknown', title: '补测试' })
    expect(threadRefItems([done(1)], new Map(), false)).toEqual([])
  })
})

describe('threadRefLayout', () => {
  it('一个线程:直接一行', () => expect(shape([item('running', 1)], false)).toEqual(['k1']))

  it('一组收着:只露要你处理的,最多三个', () => {
    expect(shape([item('blocked', 1), item('running', 2)], false)).toEqual(['k1'])
    expect(shape(many('blocked', 5), false)).toEqual(['k1', 'k2', 'k3', 'needs 2 more'])
    expect(shape(many('blocked', 5), false, 'needs')).toEqual(['k1', 'k2', 'k3', 'k4', 'k5', 'needs 2 more'])
  })

  it('一百个线程展开:进行中露四个,停下与完成各收成一行', () => {
    const items = [...many('running', 36), ...many('idle', 4, 40), ...many('completed', 60, 50)]
    expect(shape(items, false)).toEqual([])
    expect(shape(items, true)).toEqual(['moving 36 more', 'k1', 'k2', 'k3', 'k4', 'idle 4 fold', 'completed 60 fold'])
    expect(shape(items, true, 'completed')).toHaveLength(67)
  })
})

describe('threadRefHead', () => {
  it('一句话说清这一组', () => {
    expect(word(many('completed', 3))).toEqual({ mark: 'completed', word: { kind: 'all-done' } })
    expect(word([item('running', 1), item('completed', 2)])).toEqual({ mark: 'running', word: { kind: 'done', done: 1, total: 2 } })
    expect(word(many('running', 4))).toEqual({ mark: 'running', word: { kind: 'moving', n: 4 } })
    expect(word(many('blocked', 2))).toEqual({ mark: 'idle', word: { kind: 'needs', n: 2 } })
    expect(word([item('idle', 1), item('completed', 2)])).toEqual({ mark: 'idle', word: { kind: 'idle', n: 1 } })
  })
})
