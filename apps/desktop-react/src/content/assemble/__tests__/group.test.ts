import { describe, expect, it } from 'vitest'
import type { AnchoredNode } from '../anchor'
import type { ProjectedToolCall } from '../../model/segments'
import { groupNodes } from '../group'
import { presentToolCard } from '../present'


const T0 = 1_700_000_000_000

function call(id: string, toolName = 'read', patch: Record<string, unknown> = {}): ProjectedToolCall {
  return {
    id,
    toolId: toolName,
    toolName,
    arguments: {},
    status: 'completed',
    timestamp: T0,
    ...patch,
  } as unknown as ProjectedToolCall
}

const tool = (id: string, name?: string): AnchoredNode =>
  ({ node: 'tool', call: call(id, name) }) as AnchoredNode
const text = (value: string): AnchoredNode => ({ node: 'text', text: value })

describe('归组判据:相邻成组,别的节点打断', () => {
  it('相邻的两次以上折成一组', () => {
    const out = groupNodes([tool('c1'), tool('c2'), tool('c3')])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ node: 'tool-group' })
  })

  it('单发也是一组 —— 画成卡是呈现的事,不该决定「这是不是同一件东西」', () => {
    expect(groupNodes([tool('c1')])).toEqual([
      { node: 'tool-group', calls: [expect.objectContaining({ id: 'c1' })] },
    ])
  })

  it('正文打断普通工具:前后各一组,顺序不挪', () => {
    const out = groupNodes([tool('c1'), tool('c2'), text('说一句'), tool('c3'), tool('c4')])
    expect(out.map((node) => node.node)).toEqual(['tool-group', 'text', 'tool-group'])
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['c1', 'c2'])
    expect((out[2] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['c3', 'c4'])
  })

  it('正文夹在中间就是两组,不合并到正文之后', () => {
    const out = groupNodes([tool('c1'), text('说一句'), tool('c2')])
    expect(out.map((node) => node.node)).toEqual(['tool-group', 'text', 'tool-group'])
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['c1'])
    expect((out[2] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['c2'])
  })

  it('思考段不打断:思考前后的调用仍是同一组', () => {
    const reasoning: AnchoredNode = { node: 'reasoning', text: '想', placement: 'inline' }
    const out = groupNodes([tool('c1'), reasoning, tool('c2')])
    expect(out.map((node) => node.node)).toEqual(['tool-group', 'reasoning'])
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['c1', 'c2'])
  })

  it('只有空白的正文不打断:它画不出任何东西,切开只会留下两张挨着的表', () => {
    const out = groupNodes([tool('c1'), text('\n\n'), tool('c2')])
    expect(out.map((node) => node.node)).toEqual(['tool-group', 'text'])
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['c1', 'c2'])
  })

  it('图片打断:它画在屏上,不切开就会被排到后面那几次调用之后', () => {
    const image = { node: 'image', blob: { hash: 'h', bytes: 1 } } as AnchoredNode
    const out = groupNodes([tool('c1'), image, tool('c2')])
    expect(out.map((node) => node.node)).toEqual(['tool-group', 'image', 'tool-group'])
  })

  it('非工具节点原样穿过去,顺序一个都不动', () => {
    const out = groupNodes([text('一'), text('二')])
    expect(out).toEqual([text('一'), text('二')])
  })
})

describe('所有工具(含 web / 线程卡)都并进同一个 working group', () => {
  const web = (id: string, name: 'web_search' | 'web_open' = 'web_search'): AnchoredNode =>
    ({ node: 'tool', call: call(id, name) }) as AnchoredNode

  it('单发 web 也进同一个 group,不再单独成 research 段', () => {
    const out = groupNodes([web('w1')])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ node: 'tool-group' })
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['w1'])
  })

  it('web 族混序全部收进同一组,顺序不变', () => {
    const out = groupNodes([
      web('w1', 'web_search'),
      web('w2', 'web_open'),
      web('w3', 'web_open'),
      web('w4', 'web_search'),
    ])
    expect(out).toHaveLength(1)
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual([
      'w1',
      'w2',
      'w3',
      'w4',
    ])
  })

  it('web 与普通工具混排也是同一组,不再互相打断', () => {
    const out = groupNodes([web('w1'), tool('c1', 'read'), web('w2')])
    expect(out.map((node) => node.node)).toEqual(['tool-group'])
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual([
      'w1',
      'c1',
      'w2',
    ])
  })

  it('正文把同一条消息切成前后两组,正文留在原位', () => {
    const out = groupNodes([web('w1'), web('w2'), text('说一句'), web('w3')])
    expect(out.map((node) => node.node)).toEqual(['tool-group', 'text', 'tool-group'])
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['w1', 'w2'])
    expect((out[2] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual(['w3'])
  })

  it('普通工具与 web 相邻也是同一组', () => {
    const out = groupNodes([tool('c1', 'read'), tool('c2', 'read'), web('w1')])
    expect(out.map((node) => node.node)).toEqual(['tool-group'])
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual([
      'c1',
      'c2',
      'w1',
    ])
  })

  it('web 之后的普通调用也并回同一组', () => {
    const out = groupNodes([web('w1'), tool('c1', 'read')])
    expect(out.map((node) => node.node)).toEqual(['tool-group'])
    expect((out[0] as { calls: { id: string }[] }).calls.map((call) => call.id)).toEqual([
      'w1',
      'c1',
    ])
  })
})

describe('卡内同名连续聚合:数据层折,渲染层只画', () => {
  it('同名连着三次 = 一格,count 3、children 逐条', () => {
    const card = presentToolCard([call('c1'), call('c2'), call('c3')])
    expect(card.entries).toHaveLength(1)
    expect(card.entries[0]).toMatchObject({ tool: 'read', count: 3 })
    expect(card.entries[0].children.map((child) => child.call.id)).toEqual(['c1', 'c2', 'c3'])
  })

  it('不相邻的同名不聚合 —— 顺序是这一卡唯一的结构', () => {
    const card = presentToolCard([call('c1'), call('c2', 'bash'), call('c3')])
    expect(card.entries.map((entry) => `${entry.tool}×${entry.count}`)).toEqual([
      'read×1',
      'bash×1',
      'read×1',
    ])
  })

  it('steps 是时间序,与 entries 摊平之后逐条相同(失败不置顶)', () => {
    const card = presentToolCard([
      call('c1'),
      call('c2', 'read', { status: 'failed', error: '炸了' }),
      call('c3'),
    ])
    expect(card.steps.map((step) => step.call.id)).toEqual(['c1', 'c2', 'c3'])
    expect(card.entries.flatMap((entry) => entry.children).map((step) => step.call.id)).toEqual([
      'c1',
      'c2',
      'c3',
    ])
    expect(card.entries[0].children[0]).toBe(card.steps[0])
  })

  it('卡上那两个数:总次数、失败数', () => {
    const card = presentToolCard([
      call('c1'),
      call('c2', 'bash', { status: 'failed', error: '炸了' }),
      call('c3', 'read'),
    ])
    expect(card.total).toBe(3)
    expect(card.failed).toBe(1)
  })

  it('聚合格自己也记失败数(那点红长在「read ×3」那一行上)', () => {
    const card = presentToolCard([
      call('c1'),
      call('c2', 'read', { status: 'failed', error: '炸了' }),
    ])
    expect(card.entries[0]).toMatchObject({ count: 2, failed: 1 })
  })

  it('头行的总耗时是各次之和;一次都算不出就缺席,不写 0', () => {
    expect(
      presentToolCard([
        call('c1', 'read', { durationMs: 120 }),
        call('c2', 'read', { durationMs: 30 }),
      ]).head?.durationMs,
    ).toBe(150)
    expect(presentToolCard([call('c1'), call('c2')]).head?.durationMs).toBeUndefined()
  })

  it('cancelled 也计一笔失败账 —— 从人的角度「这一步没做成」是同一件事', () => {
    expect(presentToolCard([call('c1', 'read', { status: 'cancelled' })]).failed).toBe(1)
  })

  it('一次调用也有头行(working group),多步同样有', () => {
    expect(presentToolCard([call('c1')]).head).toMatchObject({
      text: 'read',
      failed: 0,
      live: false,
    })
    expect(presentToolCard([call('c1'), call('c2', 'bash')]).head).toMatchObject({
      text: 'read · bash',
      failed: 0,
      live: false,
    })
  })

  it('头行的 live 是「还有步没收场」', () => {
    const card = presentToolCard([call('c1'), call('c2', 'bash', { status: 'executing' })])
    expect(card.head?.live).toBe(true)
  })
})
