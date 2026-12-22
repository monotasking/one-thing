import { describe, expect, it } from 'vitest'
import type { ProjectedToolCall } from '../../model/segments'
import { resolveToolPresenter } from '../presenter'
import { threadMentionOf, threadRefKeyOf } from '../presenters/threads'
import '../presenters'


const T0 = 1_700_000_000_000

function call(id: string, toolName: string, patch: Record<string, unknown> = {}): ProjectedToolCall {
  return { id, toolId: toolName, toolName, arguments: {}, status: 'completed', timestamp: T0, ...patch } as unknown as ProjectedToolCall
}

const opened = (id: string, ordinal: number, sessionId: string, title = `线程 ${ordinal}`) =>
  call(id, 'thread_open', {
    arguments: { title, instructions: '开工' },
    result: { output: `线程 #T${ordinal} 已建(会话 id ${sessionId}),指令已发过去,它在后台自己跑。` },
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

  it('开线程的新原话(「线程 #T4 已开」,不带会话 id):认出短号', () => {
    const fresh = call('c1', 'thread_open', { arguments: { title: '写文档' }, result: { output: '线程 #T4 已开,指令已发过去,它在后台自己跑。' } })
    expect(threadMentionOf(fresh)).toEqual({ kind: 'open', id: null, ordinal: 4, title: '写文档' })
  })

  it('写给线程:write #T2 是发话,带短号;写文件、写 #项目 / #微信 不认', () => {
    expect(threadMentionOf(call('c1', 'write', { arguments: { path: '#T2', content: '用 8080' } }))).toEqual({ kind: 'send', ordinal: 2, id: null, title: null })
    expect(threadMentionOf(call('c1', 'write', { arguments: { path: 'src/a.ts', content: 'x' } }))).toBeNull()
    expect(threadMentionOf(call('c1', 'write', { arguments: { path: '#项目', content: 'x' } }))).toBeNull()
  })

  it('别的工具:不认', () => {
    expect(threadMentionOf(call('c1', 'bash'))).toBeNull()
  })
})

describe('呈现器:没开成的那一次照旧是工具卡里的一行', () => {
  it('开线程那一行写标题,发话那一行写短号与那句话', () => {
    const open = opened('c1', 1, 's1', '写迁移')
    const send = call('c2', 'write', { arguments: { path: '#T1', content: '顺便\n补测试' } })
    expect(resolveToolPresenter(open).row(open)).toMatchObject({ icon: 'GitBranch', name: '写迁移' })
    expect(resolveToolPresenter(send).row(send)).toMatchObject({ icon: 'GitBranch', name: '#T1', summary: '顺便 补测试' })
  })
})

describe('threadRefKeyOf:这次调用让消息带上哪个线程', () => {
  it('开线程与写给它是同一把钥匙(短号)', () => {
    expect(threadRefKeyOf(opened('c1', 3, 's3'))).toBe('T3')
    expect(threadRefKeyOf(call('c2', 'write', { arguments: { path: '#T3', content: '用 8080' } }))).toBe('T3')
  })

  it('还在开:按这次调用认;没开成、写失败、别的工具:不带', () => {
    expect(threadRefKeyOf(call('c1', 'thread_open', { status: 'executing' }))).toBe('call:c1')
    expect(threadRefKeyOf(call('c1', 'thread_open', { status: 'failed' }))).toBeNull()
    expect(threadRefKeyOf(call('c1', 'write', { status: 'failed', arguments: { path: '#T3' } }))).toBeNull()
    expect(threadRefKeyOf(call('c1', 'bash'))).toBeNull()
  })
})
