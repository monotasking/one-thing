import { describe, expect, it } from 'vitest'
import type { ProjectedMessage } from '../../../data/chat-view-types'
import type { BlockModel } from '../../model/blocks'
import { buildContextCompactContent } from '@shared/engine/context-compact-content'
import { assembleMessage, blockKey, segmentKey } from '..'
import { defaultToolPresenter } from '../../tools/presenter'


const T0 = 1_700_000_000_000

function message(patch: Partial<ProjectedMessage> = {}): ProjectedMessage {
  return {
    id: 'a1',
    role: 'assistant',
    content: '',
    timestamp: T0,
    ...patch,
  } as ProjectedMessage
}

function toolCall(patch: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    toolId: 'read',
    toolName: 'read',
    arguments: { path: 'a.txt' },
    status: 'completed',
    timestamp: T0,
    ...patch,
  }
}

describe('段序列:一条消息算成哪几段', () => {
  it('纯文本正文 = 一个 rich-text 段,里面一个段落块、一个 text 行内节点', () => {
    const segments = assembleMessage(message({ content: '第一行\n第二行' }))
    expect(segments).toEqual([
      {
        kind: 'rich-text',
        blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text: '第一行\n第二行' }] }],
        offsets: [0],
        ids: ['0:paragraph'],
        text: '第一行\n第二行',
      },
    ])
  })

  it('还在流的正文 = 原文进段,块留给渲染层(节奏缓冲的前缀)', () => {
    const [segment] = assembleMessage(message({ content: '正在写的一段', isStreaming: true }))
    expect(segment).toMatchObject({
      kind: 'rich-text',
      live: true,
      text: '正在写的一段',
      blocks: [],
      offsets: [],
    })
  })

  it('同一条消息落定之后同一条段换成解析好的块(不再带 live;原文留着,渲染层要用它把没露完的字放完)', () => {
    const [segment] = assembleMessage(message({ content: '写完了' }))
    expect(segment).toMatchObject({ kind: 'rich-text', blocks: [{ kind: 'paragraph' }] })
    expect(segment.kind === 'rich-text' && segment.live).toBeUndefined()
    expect(segment.kind === 'rich-text' && segment.text).toBe('写完了')
  })

  it('空行是段落边界 —— P1 起正文过 markdown,一段变两段', () => {
    const [segment] = assembleMessage(message({ content: 'a\n\nb' }))
    expect(segment).toMatchObject({ kind: 'rich-text' })
    expect(segment.kind === 'rich-text' && segment.blocks).toHaveLength(2)
    expect(segment.kind === 'rich-text' && segment.offsets).toEqual([0, 3])
  })

  it('空正文不产段(而不是产一个空段落)', () => {
    expect(assembleMessage(message({ content: '' }))).toEqual([])
  })

  it('顶部推理 → 思考段模型仍在,排在正文前面(UI 那一层不画)', () => {
    const segments = assembleMessage(message({ reasoning: '想一下', content: '好的' }))
    expect(segments.map((s) => s.kind)).toEqual(['thinking', 'rich-text'])
    expect(segments[0]).toMatchObject({
      kind: 'thinking',
      blocks: [{ id: 'a1#0#0', text: '想一下' }],
      preview: '想一下',
    })
  })

  it('只有推理、没有正文 → 仍然只有思考段(UI 上什么都不画)', () => {
    const [segment] = assembleMessage(message({ reasoning: '想一下', isStreaming: true }))
    expect(segment).toMatchObject({ kind: 'thinking', live: true })
  })

  it('思考不把同一轮的普通工具切开 —— 工具仍合成一个 working group', () => {
    const segments = assembleMessage(
      message({
        reasoning: '先想一下',
        contentParts: [
          { type: 'tool-call', toolCalls: [toolCall()], turnIndex: 0 },
          { type: 'reasoning', content: '再想一下', turnIndex: 0 },
          { type: 'tool-call', toolCalls: [toolCall({ id: 'c2' })], turnIndex: 0 },
        ] as never,
        toolCalls: [toolCall(), toolCall({ id: 'c2' })] as never,
        isStreaming: true,
      }),
    )
    expect(segments.map((s) => s.kind)).toEqual(['thinking', 'tool-group', 'thinking'])
  })

  it('working group 头行:还在流 = 进行中;最后一件是推理 = 思考中', () => {
    const running = assembleMessage(
      message({ content: '读一下', toolCalls: [toolCall()] as never, isStreaming: true }),
    )
    expect(running[1]).toMatchObject({
      kind: 'tool-group',
      card: { running: true, thinking: false },
    })

    const thinking = assembleMessage(
      message({
        reasoning: '先想一下',
        contentParts: [
          { type: 'tool-call', toolCalls: [toolCall()], turnIndex: 0 },
          { type: 'reasoning', content: '再想一下', turnIndex: 0 },
        ] as never,
        toolCalls: [toolCall()] as never,
        isStreaming: true,
      }),
    )
    const card = thinking.find((segment) => segment.kind === 'tool-group')
    expect(card).toMatchObject({ kind: 'tool-group', card: { running: true, thinking: true } })
  })

  it('思考夹在两次调用之间时,后一次调用一到,那块思考就不再算正在思考', () => {
    const segments = assembleMessage(
      message({
        contentParts: [
          { type: 'tool-call', toolCalls: [toolCall()], turnIndex: 0 },
          { type: 'reasoning', content: '再想一下', turnIndex: 0 },
          { type: 'tool-call', toolCalls: [toolCall({ id: 'c2' })], turnIndex: 0 },
        ] as never,
        toolCalls: [toolCall(), toolCall({ id: 'c2' })] as never,
        isStreaming: true,
      }),
    )
    expect(segments.map((s) => s.kind)).toEqual(['tool-group', 'thinking'])
    expect(segments[0]).toMatchObject({ kind: 'tool-group', card: { thinking: false } })
    expect(segments[1]).toMatchObject({ kind: 'thinking', thinking: false })
  })

  it('正文把一轮的工具切成两组,正文留在两组中间', () => {
    const segments = assembleMessage(
      message({
        contentParts: [
          { type: 'tool-call', toolCalls: [toolCall()], turnIndex: 0 },
          { type: 'text', content: '先看完了这个', turnIndex: 1 },
          { type: 'tool-call', toolCalls: [toolCall({ id: 'c2' })], turnIndex: 1 },
        ] as never,
        toolCalls: [toolCall(), toolCall({ id: 'c2' })] as never,
      }),
    )
    expect(segments.map((s) => s.kind)).toEqual(['tool-group', 'rich-text', 'tool-group'])
  })

  it('单发工具 = 一组一次(画出来是一张卡,卡里带着那次调用,抽屉惰性算详情)', () => {
    const segments = assembleMessage(
      message({ content: '读一下', toolCalls: [toolCall()] as never }),
    )
    expect(segments.map((s) => s.kind)).toEqual(['rich-text', 'tool-group'])
    expect(segments[1]).toMatchObject({
      kind: 'tool-group',
      card: {
        total: 1,
        entries: [
          {
            children: [
              {
                row: { callId: 'c1', icon: 'FileText', name: 'a.txt', status: 'completed' },
                call: { id: 'c1' },
              },
            ],
          },
        ],
      },
    })
  })

  it('相邻两次调用折成一组(B2)—— 归组是 P2 的可感知变化', () => {
    const segments = assembleMessage(
      message({
        content: '读一下',
        toolCalls: [toolCall(), toolCall({ id: 'c2', status: 'failed' })] as never,
      }),
    )
    expect(segments.map((s) => s.kind)).toEqual(['rich-text', 'tool-group'])
    expect(segments[1]).toMatchObject({
      card: { total: 2, failed: 1, head: { text: 'read ×2' } },
    })
  })

  it('拿不到 toolName 就用 toolId —— 那是事实,编一个名字是猜', () => {
    const segments = assembleMessage(
      message({ toolCalls: [toolCall({ toolName: '', toolId: 'mystery' })] as never }),
    )
    expect(segments[0]).toMatchObject({
      card: { entries: [{ children: [{ row: { name: 'mystery' } }] }] },
    })
  })

  it('认不出的状态原样带过去(渲染层再决定显示英文枚举)', () => {
    const segments = assembleMessage(
      message({ toolCalls: [toolCall({ status: 'teleported' })] as never }),
    )
    expect(segments[0]).toMatchObject({
      card: { entries: [{ children: [{ row: { status: 'teleported' } }] }] },
    })
  })
})

describe('按消息引用 memo', () => {
  it('同一个引用两次装配 = 同一个数组(不是内容相等,是同一个)', () => {
    const m = message({ content: '你好' })
    expect(assembleMessage(m)).toBe(assembleMessage(m))
  })

  it('换了引用就重算 —— 折叠器变则换引用,所以这条判据是硬的', () => {
    const first = assembleMessage(message({ content: '你好' }))
    const second = assembleMessage(message({ content: '你好' }))
    expect(second).not.toBe(first)
    expect(second).toEqual(first)
  })
})

describe('key 稳定性', () => {
  it('同一份输入两次算出逐字相同的 key', () => {
    const a = assembleMessage(message({ content: '你好' }))
    const b = assembleMessage(message({ content: '你好' }))
    expect(segmentKey('a1', 0, b[0])).toBe(segmentKey('a1', 0, a[0]))
  })

  it('末尾追加一张工具卡,前面那些段的 key 一个都不变(否则流式期间整棵重挂)', () => {
    const before = assembleMessage(message({ reasoning: '想', content: '好' }))
    const after = assembleMessage(
      message({ reasoning: '想', content: '好', toolCalls: [toolCall()] as never }),
    )
    const keysOf = (segments: typeof before) =>
      segments.map((segment, index) => segmentKey('a1', index, segment))
    expect(keysOf(after)[0]).toBe(keysOf(before)[0])
  })

  it('同一位置换了段的种类就换 key —— 那本来就该是两个组件', () => {
    const [rich] = assembleMessage(message({ content: '好' }))
    const [tool] = assembleMessage(message({ toolCalls: [toolCall()] as never }))
    expect(segmentKey('a1', 0, rich)).not.toBe(segmentKey('a1', 0, tool))
  })

  it('块 key 挂在段 key 下面派生 —— 段换了,块自然全换', () => {
    const key = segmentKey('a1', 0, { kind: 'rich-text', blocks: [], offsets: [] })
    const block: BlockModel = { kind: 'paragraph', inline: [] }
    expect(blockKey(key, 0, block)).toBe(`${key}/0:paragraph`)
    expect(blockKey('other', 0, block)).not.toBe(blockKey(key, 0, block))
  })
})

describe('兜底 presenter 的详情:参数与结果 JSON 原样', () => {
  it('落 source-fallback,reason 是机器口径的词', () => {
    const detail = defaultToolPresenter.detail(
      toolCall({ result: { text: '读到了' } }) as never,
    )
    expect(detail).toHaveLength(1)
    expect(detail[0]).toMatchObject({ kind: 'source-fallback', reason: 'tool-default' })
    expect(detail[0]).toHaveProperty('source', expect.stringContaining('读到了'))
  })

  it('结果里有环也不许它自己抛 —— 这已经是最后一层了', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    const detail = defaultToolPresenter.detail(toolCall({ result: circular }) as never)
    expect(detail[0]).toMatchObject({ kind: 'source-fallback' })
  })
})

describe('思考不进入 UI(View 返回 null,模型不删)', () => {
  it('推理段仍在模型里,但 UI 那一层不画', () => {
    const segments = assembleMessage(
      message({
        isStreaming: true,
        reasoning: '第一段推理,早就写完了。',
        content: '正文。',
        toolCalls: [toolCall()],
      } as Partial<ProjectedMessage>),
    )
    expect(segments.some((segment) => segment.kind === 'thinking')).toBe(true)
    expect(segments.map((segment) => segment.kind)).toEqual(['thinking', 'rich-text', 'tool-group'])
  })
})

describe('压缩标记:system 消息按内容自述分类', () => {
  const compactContent = buildContextCompactContent({
    status: 'completed',
    compactedMessageCount: 42,
    summary: '## 已完成\n\n- 修了那条夹法',
    retainedContextSize: 96_000,
    contextSizeBefore: 701_297,
  })

  it('压缩标记 → 一个 compact 段(正文里那坨 JSON 一个字都不上屏)', () => {
    const segments = assembleMessage(
      message({ id: 'sys-1', role: 'system', content: compactContent }),
    )
    expect(segments).toHaveLength(1)
    expect(segments[0].kind).toBe('compact')
    expect(segments[0].kind === 'compact' && segments[0].marker).toMatchObject({
      status: 'completed',
      compactedMessageCount: 42,
      contextSizeBefore: 701_297,
      retainedContextSize: 96_000,
    })
    expect(segments.some((s) => s.kind === 'rich-text')).toBe(false)
  })

  it('别的 system 消息照常走 rich-text —— 分类不是「system 一律不画字」', () => {
    const segments = assembleMessage(
      message({ id: 'sys-2', role: 'system', content: '会话已从 deepseek 切到 claude。' }),
    )
    expect(segments.map((s) => s.kind)).toEqual(['rich-text'])
    expect(segments[0].kind === 'rich-text' && segments[0].blocks[0]).toMatchObject({
      kind: 'paragraph',
    })
  })
})
