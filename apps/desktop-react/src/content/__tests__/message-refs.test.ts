import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectedMessage } from '../../data/chat-view-types'
import { assembleMessage } from '../assemble'
import { registerMessageRefKind } from '../message-ref-kinds'
import { placeRefs } from '../message-refs'
import type { ProjectedToolCall } from '../model/segments'
import { threadRefKeyOf } from '../tools/presenters/threads'

function call(id: string, toolName: string, patch: Record<string, unknown> = {}): ProjectedToolCall {
  return { id, toolId: toolName, toolName, arguments: {}, status: 'completed', timestamp: 1, ...patch } as unknown as ProjectedToolCall
}
const opened = (id: string, ordinal: number) => call(id, 'thread_open', { arguments: { title: `线程 ${ordinal}` }, result: { output: `线程 #T${ordinal} 已开` } })
const sent = (id: string, ordinal: number, patch: Record<string, unknown> = {}) => call(id, 'write', { arguments: { path: `#T${ordinal}`, content: '接着' }, ...patch })
const message = (id: string, ...toolCalls: ProjectedToolCall[]): ProjectedMessage =>
  ({ id, role: 'assistant', content: '好', timestamp: 1, toolCalls }) as unknown as ProjectedMessage
const placed = (messages: ProjectedMessage[]) => Object.fromEntries([...placeRefs(messages)].map(([id, refs]) => [id, refs.map((ref) => ref.key)]))

let present = true
let off = () => {}
beforeEach(() => {
  present = true
  off = registerMessageRefKind({ available: () => present, keyOf: threadRefKeyOf, Component: () => null })
})
afterEach(() => off())

describe('placeRefs:每个线程只挂在最近一次提到它的消息上', () => {
  it('写给 T1 之后引用挪过去,T2 留在原处', () => {
    expect(placed([message('a', opened('o1', 1), opened('o2', 2))])).toEqual({ a: ['T1', 'T2'] })
    expect(placed([message('a', opened('o1', 1), opened('o2', 2)), message('b', sent('s1', 1))])).toEqual({ a: ['T2'], b: ['T1'] })
  })

  it('旧消息的引用全挪走了就不再带', () => {
    expect(placed([message('a', opened('o1', 1)), message('b', sent('s1', 1))])).toEqual({ b: ['T1'] })
  })

  it('同一条消息里开了又写:只一个', () => {
    expect(placed([message('a', opened('o1', 1), sent('s1', 1))])).toEqual({ a: ['T1'] })
  })

  it('没写成的不挪', () => {
    expect(placed([message('a', opened('o1', 1)), message('b', sent('s1', 1, { status: 'failed' }))])).toEqual({ a: ['T1'] })
  })

  it('别的消息变了,没变的那条拿到同一个数组(那一行不重渲)', () => {
    const a = message('a', opened('o1', 1))
    const before = placeRefs([a, message('b')])
    const after = placeRefs([a, message('b', opened('o2', 2))], before)
    expect(after.get('a')).toBe(before.get('a'))
  })
})

describe('装配:挂成引用的调用不进工具卡', () => {
  const kinds = (m: ProjectedMessage) => assembleMessage(m).map((segment) => (segment.kind === 'tool-group' ? segment.card.steps.map((step) => step.row.callId) : segment.kind))

  it('开线程从工具组里拿掉,别的工具照旧', () => {
    expect(kinds(message('k1', call('r', 'read'), opened('o1', 1), call('b', 'bash')))).toContainEqual(['r', 'b'])
  })

  it('没开成的留在工具卡里', () => {
    expect(kinds(message('k2', call('o1', 'thread_open', { status: 'failed', arguments: { title: 'x' } })))).toContainEqual(['o1'])
  })

  it('没有线程数据的后端:照旧是工具卡', () => {
    present = false
    expect(kinds(message('k3', opened('o1', 1)))).toContainEqual(['o1'])
  })
})
