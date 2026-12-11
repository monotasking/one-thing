import { beforeEach, describe, expect, it } from 'vitest'
import {
  createSessionProjectionState,
  reduceSessionProjection,
} from '@shared/session/projection/reducer'
import { materializeChatMessagesCached, messageStamp } from '../../../data/chat-materialize'
import { StreamWater } from '../../../data/stream-water'
import { __resetAssembleCacheForTests, assembleMessage } from '../index'


const T0 = 1_700_000_000_000

type Ev = { seq: number; time: number; type: string; data: unknown }

const ledger = (): Ev[] => [
  { seq: 1, time: T0, type: 'session/created', data: { sessionId: 's1' } },
  {
    seq: 2,
    time: T0,
    type: 'user/message',
    data: { message: { id: 'u1', role: 'user', content: '第一问', timestamp: T0 } },
  },
  { seq: 3, time: T0, type: 'run/start', data: { runId: 'r1', kind: 'chat', assistantMessageId: 'a1', timestamp: T0 } },
  {
    seq: 4,
    time: T0,
    type: 'assistant/chunks',
    data: {
      runId: 'r1',
      requestIndex: 0,
      messageId: 'a1',
      partIndex: 0,
      kind: 'text',
      time0: T0,
      dt: [0],
      text: ['# 标题\n\n一段正文,外加 `code`。'],
    },
  },
  { seq: 5, time: T0, type: 'run/end', data: { runId: 'r1', outcome: 'completed' } },
]

const OPTS = {} as Parameters<typeof materializeChatMessagesCached>[1]

function foldAll(): ReturnType<typeof materializeChatMessagesCached> {
  let state = createSessionProjectionState()
  for (const event of ledger()) state = reduceSessionProjection(state, event as never)
  return materializeChatMessagesCached(state, OPTS, 0)
}

beforeEach(() => {
  __resetAssembleCacheForTests()
})

describe('装配缓存活过换会话', () => {
  it('同一份账本折两次:对象是两组,装配结果原样复用', () => {
    const first = foldAll().messages
    const second = foldAll().messages

    const a = first.find((m) => m.id === 'a1')!
    const b = second.find((m) => m.id === 'a1')!
    expect(b).not.toBe(a)
    expect(messageStamp(b)).toBe(messageStamp(a))

    expect(assembleMessage(b)).toBe(assembleMessage(a))
  })

  it('清了那张表就不再复用 —— 复用真的来自它,不是别处的巧合', () => {
    const a = foldAll().messages.find((m) => m.id === 'a1')!
    const kept = assembleMessage(a)
    __resetAssembleCacheForTests()
    const b = foldAll().messages.find((m) => m.id === 'a1')!
    expect(assembleMessage(b)).not.toBe(kept)
  })

  it('活消息拿不到章,永远走全算(内容真的在变,复用会画错)', () => {
    let state = createSessionProjectionState()
    for (const event of ledger()) state = reduceSessionProjection(state, event as never)
    const water = new StreamWater()
    water.feed(
      { messageId: 'a1', partIndex: 0, gen: 0, kind: 'text', charOffset: 0 } as never,
      '# 标题\n\n一段正文,外加 `code`。还在打的这一截。',
    )
    const merged = materializeChatMessagesCached(state, OPTS, 0, water).messages.find(
      (m) => m.id === 'a1',
    )!
    const settled = materializeChatMessagesCached(state, OPTS, 0).messages.find(
      (m) => m.id === 'a1',
    )!
    expect(merged).not.toBe(settled)
    expect(messageStamp(merged)).toBeUndefined()
    expect(assembleMessage(merged)).not.toBe(assembleMessage(settled))
  })
})
