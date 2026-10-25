import { describe, expect, it } from 'vitest'
import type { AnchoredNode } from '../../assemble/anchor'
import { groupNodes } from '../../assemble/group'
import { presentToolCard } from '../../assemble/present'
import type { ProjectedToolCall } from '../../model/segments'
import { registerToolCardFace, toolCardFaceOf } from '../card-faces'
import { resolveToolPresenter } from '../presenter'
import { THREAD_CARD_FACE, threadMentionOf } from '../presenters/threads'
// 与生产同一个 barrel(表是模块级的)。
import '../presenters'

/**
 * 线程那一族调用的呈现器与卡面(10-25 方案一「开线程显示成工具卡」):认得出「这次调用说的是哪个线程」、
 * 一行的兜底画法、自述卡面名;归组时族一换就断卡,卡的模型带上卡面名;卡面表按名字认组件。
 */

const T0 = 1_700_000_000_000

function call(id: string, toolName: string, patch: Record<string, unknown> = {}): ProjectedToolCall {
  return { id, toolId: toolName, toolName, arguments: {}, status: 'completed', timestamp: T0, ...patch } as unknown as ProjectedToolCall
}

const opened = (id: string, ordinal: number, sessionId: string, title = `线程 ${ordinal}`) =>
  call(id, 'thread_open', {
    arguments: { title, instructions: '开工' },
    result: { output: `线程 T${ordinal} 已开,会话 id ${sessionId};指令已发过去,它在后台自己跑。结果从看板(环境块 threads)与 thread_read 来,不用等。` },
  })

describe('threadMentionOf:这次调用说的是哪个线程', () => {
  it('开线程收场了:结果原话里的会话 id 与短号,参数里的标题', () => {
    expect(threadMentionOf(opened('c1', 3, 'sess-abc_9', '修复登录超时'))).toEqual({
      kind: 'open',
      id: 'sess-abc_9',
      ordinal: 3,
      title: '修复登录超时',
    })
  })

  it('开线程还在跑:只有标题(不编 id)', () => {
    expect(threadMentionOf(call('c1', 'thread_open', { status: 'executing', arguments: { title: '补测试' } }))).toEqual({
      kind: 'open',
      id: null,
      ordinal: null,
      title: '补测试',
    })
  })

  it('发话:「T2」是短号,别的当会话 id', () => {
    expect(threadMentionOf(call('c1', 'thread_send', { arguments: { thread: 'T2', text: '用 8080' } }))).toMatchObject({ kind: 'send', ordinal: 2, id: null })
    expect(threadMentionOf(call('c1', 'thread_send', { arguments: { thread: ' t7 ', text: 'x' } }))).toMatchObject({ ordinal: 7 })
    expect(threadMentionOf(call('c1', 'thread_send', { arguments: { thread: 'sess-1', text: 'x' } }))).toMatchObject({ id: 'sess-1', ordinal: null })
  })

  it('别的工具:不认', () => {
    expect(threadMentionOf(call('c1', 'bash'))).toBeNull()
  })
})

describe('呈现器:兜底那一行与卡面名', () => {
  it('开线程那一行写标题,发话那一行写短号与那句话;两只都自述卡面名', () => {
    const open = opened('c1', 1, 's1', '写迁移')
    const send = call('c2', 'thread_send', { arguments: { thread: 'T1', text: '顺便\n补测试' } })
    expect(resolveToolPresenter(open).row(open)).toMatchObject({ icon: 'GitBranch', name: '写迁移' })
    expect(resolveToolPresenter(send).row(send)).toMatchObject({ icon: 'GitBranch', name: 'T1', summary: '顺便 补测试' })
    expect(resolveToolPresenter(open).face).toBe(THREAD_CARD_FACE)
    expect(resolveToolPresenter(send).face).toBe(THREAD_CARD_FACE)
    expect(resolveToolPresenter(call('c3', 'read')).face).toBeUndefined()
  })
})

describe('归组:自带卡面的那一族自成一张卡', () => {
  const node = (c: ProjectedToolCall): AnchoredNode => ({ node: 'tool', call: c }) as AnchoredNode

  it('read · 开线程 · 开线程 · bash → 三张卡,中间那张只有线程那一族、带卡面名', () => {
    const out = groupNodes([node(call('r', 'read')), node(opened('o1', 1, 's1')), node(opened('o2', 2, 's2')), node(call('b', 'bash'))])
    expect(out.map((one) => (one.node === 'tool-group' ? one.calls.map((c) => c.id) : one.node))).toEqual([['r'], ['o1', 'o2'], ['b']])
    const middle = out[1]
    if (middle.node !== 'tool-group') throw new Error('中间那一段该是工具卡')
    expect(presentToolCard(middle.calls).face).toBe(THREAD_CARD_FACE)
    const first = out[0]
    if (first.node !== 'tool-group') throw new Error('第一段该是工具卡')
    expect(presentToolCard(first.calls).face).toBeUndefined()
  })

  it('说不齐一个卡面名的一串(不经归组拼起来的)不带卡面名 —— 画回工具卡', () => {
    expect(presentToolCard([opened('o1', 1, 's1'), call('r', 'read')]).face).toBeUndefined()
  })
})

describe('卡面表', () => {
  it('按名字认组件;同名再登记换掉;撤销只撤自己那一格', () => {
    const A = () => null
    const B = () => null
    const offA = registerToolCardFace('probe-face', A)
    expect(toolCardFaceOf('probe-face')).toBe(A)
    const offB = registerToolCardFace('probe-face', B)
    expect(toolCardFaceOf('probe-face')).toBe(B)
    offA()
    expect(toolCardFaceOf('probe-face')).toBe(B)
    offB()
    expect(toolCardFaceOf('probe-face')).toBeUndefined()
    expect(toolCardFaceOf(undefined)).toBeUndefined()
  })
})
