import { describe, expect, it } from 'vitest'
import type { ProjectedMessage } from '../../../data/chat-view-types'
import { anchorMessage } from '../anchor'
import { assembleMessage } from '..'


const T0 = 1_700_000_000_000

function call(id: string, patch: Record<string, unknown> = {}) {
  return {
    id,
    toolId: 'read',
    toolName: 'read',
    arguments: { path: `${id}.txt` },
    status: 'completed',
    timestamp: T0,
    ...patch,
  }
}

function step(callId: string, turnIndex: number) {
  return { id: `s-${callId}`, type: 'tool-call', title: 't', status: 'completed', timestamp: T0, turnIndex, toolCallId: callId, toolCall: call(callId) }
}

function message(patch: Partial<ProjectedMessage> = {}): ProjectedMessage {
  return { id: 'a1', role: 'assistant', content: '', timestamp: T0, ...patch } as ProjectedMessage
}

function twoTurnMessage(): ProjectedMessage {
  return message({
    content: '先看看这个再看看那个',
    contentParts: [
      { type: 'text', content: '先看看', turnIndex: 0 },
      { type: 'text', content: '这个', turnIndex: 0 },
      { type: 'text', content: '再看看那个', turnIndex: 1 },
    ],
    steps: [step('c1', 0), step('c2', 1)],
    toolCalls: [call('c1'), call('c2')],
  } as Partial<ProjectedMessage>)
}

describe('锚点归位:工具段插在它发生的那处正文之间', () => {
  it('停止等待提问后,历史页中未结算的正文仍在本轮工具之前', () => {
    const input = message({
      content: '前文这次已输出的正文',
      contentParts: [
        { type: 'text', content: '前文', turnIndex: 1 },
        { type: 'reasoning', content: '想一想', turnIndex: 2 },
      ],
      steps: [step('read', 1), step('ask', 3)],
      toolCalls: [call('read'), call('ask', { toolName: 'ask_user', status: 'cancelled' })],
    } as Partial<ProjectedMessage>)
    const nodes = anchorMessage(input)
    expect(nodes.map(node => node.node)).toEqual(['text', 'tool', 'reasoning', 'text', 'tool'])
    expect(nodes[3]).toEqual({ node: 'text', text: '这次已输出的正文' })
    expect(input.contentParts).toHaveLength(2)
    expect(anchorMessage(input)).toEqual(nodes)
  })

  it('已经带工具锚点的停止快照也保留正文,不挪到提问之后', () => {
    const input = message({
      content: '前文尾段',
      contentParts: [
        { type: 'text', content: '前文', turnIndex: 1 },
        { type: 'data-steps', turnIndex: 1 },
        { type: 'data-steps', turnIndex: 2 },
      ],
      steps: [step('read', 1), step('ask', 2)],
      toolCalls: [call('read'), call('ask', { status: 'cancelled' })],
    } as Partial<ProjectedMessage>)
    expect(anchorMessage(input).map(node => node.node === 'text' ? node.text : node.node)).toEqual([
      '前文', 'tool', '尾段', 'tool',
    ])
  })

  it('不补用户消息中的模型上下文,也不拼接与 parts 不同源的正文', () => {
    for (const input of [
      message({ role: 'user', content: '显示文本<skill>隐藏上下文</skill>', contentParts: [{ type: 'text', content: '显示文本' }] }),
      message({ content: '另一份内容', contentParts: [{ type: 'text', content: '显示文本' }] }),
      message({ content: '显示文本', contentParts: [{ type: 'text', content: '显示文本' }] }),
    ]) expect(anchorMessage(input)).toEqual([{ node: 'text', text: '显示文本' }])
  })

  it('按 turnIndex 织进序列 —— 不再一律挂尾', () => {
    const nodes = anchorMessage(twoTurnMessage())
    expect(nodes.map((node) => node.node)).toEqual(['text', 'tool', 'text', 'tool'])
    expect(nodes[1]).toMatchObject({ node: 'tool', call: { id: 'c1' } })
    expect(nodes[3]).toMatchObject({ node: 'tool', call: { id: 'c2' } })
  })

  it('对照旧序:同一条消息在「一律挂尾」的读法下是 text · tool · tool', () => {
    const nodes = anchorMessage(twoTurnMessage())
    const tailOrder = [
      ...nodes.filter((node) => node.node !== 'tool'),
      ...nodes.filter((node) => node.node === 'tool'),
    ]
    expect(tailOrder.map((node) => node.node)).toEqual(['text', 'text', 'tool', 'tool'])
    expect(nodes.map((node) => node.node)).not.toEqual(tailOrder.map((node) => node.node))
  })

  it('相邻文本 part 合并成一段 —— 一个 <p> 不许被 part 边界劈成两个', () => {
    const nodes = anchorMessage(twoTurnMessage())
    expect(nodes[0]).toEqual({ node: 'text', text: '先看看这个' })
  })

  it('没有 contentParts 的老消息:按正文现搭一格,再走同一条合成', () => {
    const nodes = anchorMessage(
      message({ content: '读一下', toolCalls: [call('c1')] } as Partial<ProjectedMessage>),
    )
    expect(nodes.map((node) => node.node)).toEqual(['text', 'tool'])
  })

  it('只有 toolCalls 没有 steps 的更老消息:走 core 的 tool-call 兜底锚点', () => {
    const nodes = anchorMessage(
      message({
        content: '读一下',
        contentParts: [{ type: 'text', content: '读一下' }],
        toolCalls: [call('c1'), call('c2')],
      } as Partial<ProjectedMessage>),
    )
    expect(nodes.map((node) => node.node)).toEqual(['text', 'tool', 'tool'])
  })

  it('锚点盖不全时剩下的调用挂尾 —— 屏幕上少一张卡就是说谎', () => {
    const nodes = anchorMessage(
      message({
        contentParts: [{ type: 'text', content: '嗯', turnIndex: 0 }],
        steps: [step('c1', 0)],
        toolCalls: [call('c1'), call('c2')],
      } as Partial<ProjectedMessage>),
    )
    expect(nodes.filter((node) => node.node === 'tool')).toHaveLength(2)
  })

  it('同一次调用只出现一次(锚点 + 挂尾兜底不许重复计数)', () => {
    const nodes = anchorMessage(twoTurnMessage())
    const ids = nodes.flatMap((node) => (node.node === 'tool' ? [node.call.id] : []))
    expect(ids).toEqual(['c1', 'c2'])
  })

  it('顶部推理仍在最前;行内推理按它在 parts 里的位置就位', () => {
    const nodes = anchorMessage(
      message({
        reasoning: '先想想',
        content: '好的',
        contentParts: [
          { type: 'reasoning', content: '再想想', turnIndex: 0 },
          { type: 'text', content: '好的', turnIndex: 0 },
        ],
      } as Partial<ProjectedMessage>),
    )
    expect(nodes).toEqual([
      { node: 'reasoning', text: '先想想', placement: 'top' },
      { node: 'reasoning', text: '再想想', placement: 'inline' },
      { node: 'text', text: '好的' },
    ])
  })

  it('装配之后:两轮消息算成 正文 · 工具 · 正文 · 工具 四段', () => {
    expect(assembleMessage(twoTurnMessage()).map((segment) => segment.kind)).toEqual([
      'rich-text',
      'tool-group',
      'rich-text',
      'tool-group',
    ])
  })
})

describe('脱水形的 step:只有 toolCallId,没有 toolCall', () => {
  function dehydratedStep(callId: string, turnIndex: number) {
    const { toolCall: _dropped, ...rest } = step(callId, turnIndex)
    return rest
  }

  function importedMessage(): ProjectedMessage {
    return message({
      content: '先看看这个再看看那个',
      contentParts: [
        { type: 'text', content: '先看看', turnIndex: 0 },
        { type: 'text', content: '这个', turnIndex: 0 },
        { type: 'text', content: '再看看那个', turnIndex: 1 },
      ],
      steps: [dehydratedStep('c1', 0), dehydratedStep('c2', 1)],
      toolCalls: [call('c1'), call('c2')],
    } as Partial<ProjectedMessage>)
  }

  it('按 toolCallId 认领 —— 位置与带 toolCall 的那一份逐项相同', () => {
    const nodes = anchorMessage(importedMessage())
    expect(nodes.map((node) => node.node)).toEqual(['text', 'tool', 'text', 'tool'])
    expect(nodes[1]).toMatchObject({ node: 'tool', call: { id: 'c1' } })
    expect(nodes[3]).toMatchObject({ node: 'tool', call: { id: 'c2' } })
    expect(nodes.map((node) => node.node)).toEqual(
      anchorMessage(twoTurnMessage()).map((node) => node.node),
    )
  })

  it('反证:认不出来的那个照旧挂尾 —— 不是「认不到就不画」', () => {
    const nodes = anchorMessage(
      message({
        contentParts: [{ type: 'text', content: '嗯', turnIndex: 0 }],
        steps: [dehydratedStep('c1', 0), dehydratedStep('c2', 0)],
        toolCalls: [call('c1')],
      } as Partial<ProjectedMessage>),
    )
    expect(nodes.flatMap((node) => (node.node === 'tool' ? [node.call.id] : []))).toEqual(['c1'])
  })
})

describe('多轮工具:活尾巴那一段落在它那一轮的工具之后', () => {
  function midFlight(tailTurn?: number): ProjectedMessage {
    return message({
      content: '第一轮正文',
      contentParts: [
        { type: 'text', content: '第一轮正文' },
        { type: 'text', content: '第二轮正文', ...(tailTurn !== undefined ? { turnIndex: tailTurn } : {}) },
      ],
      steps: [step('c1', 1)],
      toolCalls: [call('c1')],
    } as Partial<ProjectedMessage>)
  }

  it('带轮次号:正文 · 工具 · 正文', () => {
    expect(anchorMessage(midFlight(2)).map((node) => node.node)).toEqual(['text', 'tool', 'text'])
    expect(assembleMessage(midFlight(2)).map((segment) => segment.kind)).toEqual([
      'rich-text',
      'tool-group',
      'rich-text',
    ])
  })

  it('反证 —— 尾巴那一格不带轮次号时,工具被挤到全部正文之后(修前那一形)', () => {
    expect(anchorMessage(midFlight()).map((node) => node.node)).toEqual(['text', 'tool'])
  })
})


describe('一次调用只有一张表(C2-b)', () => {
  it('表里那一份**压过** step 上那一份 —— 活流盖上去的字段读得到', () => {
    const withProgress = call('c1', { status: 'executing', progress: { outputTail: 'line 20' } })
    const nodes = anchorMessage(
      message({
        contentParts: [{ type: 'text', content: '嗯', turnIndex: 0 }],
        steps: [step('c1', 0)],
        toolCalls: [withProgress],
      } as Partial<ProjectedMessage>),
    )
    const tool = nodes.find((node) => node.node === 'tool')
    expect(tool).toMatchObject({ node: 'tool', call: { id: 'c1' } })
    expect((tool as { call: { progress?: unknown } }).call.progress).toEqual({ outputTail: 'line 20' })
  })

  it('表里没有它才退回 step 上那一份 —— 一张卡都不许少', () => {
    const nodes = anchorMessage(
      message({
        contentParts: [{ type: 'text', content: '嗯', turnIndex: 0 }],
        steps: [step('c1', 0)],
        toolCalls: [],
      } as Partial<ProjectedMessage>),
    )
    expect(nodes.flatMap((node) => (node.node === 'tool' ? [node.call.id] : []))).toEqual(['c1'])
  })
})
