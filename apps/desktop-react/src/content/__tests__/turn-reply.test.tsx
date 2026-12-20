import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BlockCtx } from '../blocks/registry'
import type { BlockModel } from '../model/blocks'
import type { SegmentModel } from '../model/segments'
import { useStageStore } from '../../stage/store'
import { chatSources } from '../../data/chat-source'
import type { ProjectedMessage } from '../../data/chat-view-types'
import { assembleMessage } from '../assemble'
import { GeometryReportContext } from '../geometry-report'
import type { GeometryReport } from '../geometry-report'
import { TurnReply } from '../message/TurnReply'

const CTX: BlockCtx = { messageId: 'm1', streaming: false, sessionId: 's1' }

const ANSWER: BlockModel = { kind: 'paragraph', inline: [{ type: 'text', text: '答' }] }

function thinking(preview = '想', live = false): SegmentModel {
  return { kind: 'thinking', blocks: [], tail: '', live, thinking: live, preview, latest: preview }
}

function answer(): SegmentModel {
  return { kind: 'rich-text', blocks: [ANSWER], offsets: [0] }
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

function readCall(id: string, status = 'completed') {
  return {
    id,
    toolId: 'read',
    toolName: 'read',
    arguments: { path: `${id}.txt` },
    status,
    timestamp: Date.now() - 1_000,
  }
}

function assembled(id: string, parts: readonly Record<string, unknown>[], streaming = false): SegmentModel[] {
  const calls = parts.flatMap((part) => (part.type === 'tool-call' ? (part.toolCalls as unknown[]) : []))
  return assembleMessage({
    id,
    role: 'assistant',
    content: '',
    timestamp: Date.now(),
    contentParts: parts,
    toolCalls: calls,
    isStreaming: streaming,
  } as unknown as ProjectedMessage)
}

function paragraph(container: HTMLElement, text: string): HTMLElement {
  const found = Array.from(container.querySelectorAll('p')).find((p) => p.textContent === text)
  expect(found, `应当画出「${text}」`).toBeDefined()
  return found!
}

function follows(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

function heads(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-tool-head]'))
}

function headTitle(head: HTMLElement): string {
  return head.querySelector('[data-tool-head-title]')?.textContent ?? ''
}

function statusLine(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('[data-tool-status-head]')
}

function statusText(line: HTMLElement): string {
  return line.querySelector('[data-tool-head-title]')?.textContent ?? ''
}

const tool = (id: string, status = 'completed') => ({ type: 'tool-call', toolCalls: [readCall(id, status)], turnIndex: 0 })
const reasoning = (content: string) => ({ type: 'reasoning', content, turnIndex: 0 })
const text = (content: string, turnIndex = 1) => ({ type: 'text', content, turnIndex })

describe('没有过程头:段直接摆在消息框里', () => {
  it('工具、说明、工具、回答依次排开,全是消息框的直接子项,没有过程头与终点标记', () => {
    const segments = assembled('m9', [
      { type: 'tool-call', toolCalls: [readCall('c1')], turnIndex: 0 },
      { type: 'text', content: '先看完了这个', turnIndex: 1 },
      { type: 'tool-call', toolCalls: [readCall('c2')], turnIndex: 1 },
      { type: 'text', content: '结论', turnIndex: 2 },
    ])
    const { container } = render(<TurnReply messageId="m9" segments={segments} streaming={false} ctx={CTX} />)
    const cards = container.querySelectorAll('[data-tool-card]')
    expect(cards).toHaveLength(2)
    const order = [cards[0]!, paragraph(container, '先看完了这个'), cards[1]!, paragraph(container, '结论')]
    for (const el of order) expect(el.parentElement).toBe(container)
    for (let i = 1; i < order.length; i += 1) expect(follows(order[i - 1]!, order[i]!)).toBe(true)
    expect(container.querySelector('[data-working-group]')).toBeNull()
    expect(container.querySelector('[data-turn-fold-end]')).toBeNull()
  })

  it('流式结束那一下,工具卡、它的头与回答都还是原来的 DOM 节点', () => {
    const parts = [tool('c1'), text('结论')]
    const view = render(<TurnReply messageId="m11" segments={assembled('m11', parts, true)} streaming ctx={CTX} />)
    const card = view.container.querySelector('[data-tool-card]')
    const head = heads(view.container)[0]
    const answerText = paragraph(view.container, '结论')
    view.rerender(<TurnReply messageId="m11" segments={assembled('m11', parts)} streaming={false} ctx={CTX} />)
    expect(view.container.querySelector('[data-tool-card]')).toBe(card)
    expect(heads(view.container)[0]).toBe(head)
    expect(paragraph(view.container, '结论')).toBe(answerText)
  })

  it('收场时不报几何、不动滚动', () => {
    const calls: unknown[] = []
    const report: GeometryReport = {
      toggle: (change) => {
        calls.push(change)
        return change.open
      },
      jump: (change) => {
        calls.push(change)
      },
    }
    const segments = assembled('m12', [tool('c1'), text('结论')])
    const tree = (streaming: boolean) => (
      <GeometryReportContext.Provider value={report}>
        <div data-follow="pinned">
          <TurnReply messageId="m12" segments={segments} streaming={streaming} ctx={CTX} />
        </div>
      </GeometryReportContext.Provider>
    )
    const view = render(tree(true))
    view.rerender(tree(false))
    expect(calls).toEqual([])
  })
})

describe('流式期间由工具组的头报状态,不报做了几条', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('工具在跑:头写「正在读文件 · 哪个文件」并流光,不写读了几个、不写用时', () => {
    const segments = assembled('m22', [tool('c1', 'executing')], true)
    const { container } = render(<TurnReply messageId="m22" segments={segments} streaming ctx={CTX} />)
    const [head] = heads(container)
    expect(headTitle(head!)).toBe('正在读文件 · c1.txt')
    expect(head!.textContent).not.toContain('读取了')
    expect(head!.querySelector('[data-shimmer]')).not.toBeNull()
    expect(statusLine(container)).toBeNull()
  })

  it('工具做完、在等下一轮:头写「等待响应」,还是不写读了几个', () => {
    const segments = assembled('m30', [tool('c1')], true)
    const { container } = render(<TurnReply messageId="m30" segments={segments} streaming ctx={CTX} />)
    const [head] = heads(container)
    expect(headTitle(head!)).toBe('等待响应')
    expect(head!.textContent).not.toContain('读取了')
    expect(head!.getAttribute('data-tool-tone')).toBe('busy')
  })

  it('工具组后面接着在思考:头写「思考中」,不另起一行状态', () => {
    const segments = assembled('m31', [tool('c1'), reasoning('再想想')], true)
    const { container } = render(<TurnReply messageId="m31" segments={segments} streaming ctx={CTX} />)
    const [head] = heads(container)
    expect(headTitle(head!)).toBe('思考中')
    expect(statusLine(container)).toBeNull()
    expect(container.querySelector('[data-testid="chat-thought"]')).toBeNull()
  })

  it('被说明隔开的上一组已经收场:上一组写读了几个,只有最后一组报状态', () => {
    const segments = assembled('m32', [tool('c1'), text('接着看'), { ...tool('c2', 'executing'), turnIndex: 1 }], true)
    const { container } = render(<TurnReply messageId="m32" segments={segments} streaming ctx={CTX} />)
    const [first, second] = heads(container)
    expect(headTitle(first!)).toBe('读取了 1 个文件')
    expect(first!.querySelector('[data-shimmer]')).toBeNull()
    expect(headTitle(second!)).toBe('正在读文件 · c2.txt')
  })

  it('收场后头写读了几个,不再流光', () => {
    const parts = [tool('c1'), text('结论')]
    const view = render(<TurnReply messageId="m24" segments={assembled('m24', [tool('c1')], true)} streaming ctx={CTX} />)
    const head = heads(view.container)[0]!
    expect(headTitle(head)).toBe('等待响应')
    view.rerender(<TurnReply messageId="m24" segments={assembled('m24', parts)} streaming={false} ctx={CTX} />)
    expect(heads(view.container)[0]).toBe(head)
    expect(headTitle(head)).toBe('读取了 1 个文件')
    expect(head.querySelector('[data-shimmer]')).toBeNull()
  })

  it('有工具在等授权时写「等待你确认」,不流光', () => {
    const segments = assembled('m23', [{ type: 'tool-call', toolCalls: [readCall('c9', 'executing')], turnIndex: 0 }], true)
    act(() => {
      chatSources.ensure('s1').store.setState({
        permissions: { c9: { toolCallId: 'c9', permissionId: 'p9', title: '读文件', type: 'read', permissionQueued: false, canRespond: true } },
      } as never)
    })
    const { container } = render(<TurnReply messageId="m23" segments={segments} streaming ctx={CTX} />)
    const [head] = heads(container)
    expect(headTitle(head!)).toBe('等待你确认')
    expect(head!.querySelector('[data-shimmer]')).toBeNull()
    act(() => {
      chatSources.ensure('s1').store.setState({ permissions: {} } as never)
    })
  })
})

describe('还没有工具组时,用同一种样子的一行状态顶上', () => {
  it('发出去还没有任何段:一行「等待响应」;开始思考换成「思考中」,还是同一个节点', () => {
    const view = render(<TurnReply messageId="m15" segments={[]} streaming ctx={CTX} />)
    const line = statusLine(view.container)!
    expect(statusText(line)).toBe('等待响应')
    expect(line.querySelector('[data-shimmer]')).not.toBeNull()
    view.rerender(<TurnReply messageId="m15" segments={[thinking('想', true)]} streaming ctx={CTX} />)
    expect(statusLine(view.container)).toBe(line)
    expect(statusText(line)).toBe('思考中')
  })

  it('第一张工具卡出来,那一行就让给工具组的头', () => {
    const view = render(<TurnReply messageId="m33" segments={[thinking('想', true)]} streaming ctx={CTX} />)
    expect(statusLine(view.container)).not.toBeNull()
    view.rerender(<TurnReply messageId="m33" segments={assembled('m33', [reasoning('想'), tool('c1', 'executing')], true)} streaming ctx={CTX} />)
    expect(statusLine(view.container)).toBeNull()
    expect(headTitle(heads(view.container)[0]!)).toBe('正在读文件 · c1.txt')
  })

  it('正文在流时不挂状态行:字本身就是在动的信号', () => {
    const { container } = render(<TurnReply messageId="m34" segments={[thinking(), answer()]} streaming ctx={CTX} />)
    expect(statusLine(container)).toBeNull()
    expect(container.textContent).toContain('答')
  })

  it('说完一段话又开始思考:状态行接在那段话后面', () => {
    const segments = [answer(), thinking('还在想', true)]
    const { container } = render(<TurnReply messageId="m35" segments={segments} streaming ctx={CTX} />)
    const line = statusLine(container)!
    expect(statusText(line)).toBe('思考中')
    expect(follows(paragraph(container, '答'), line)).toBe(true)
  })

  it('不在流的消息永远不挂状态行', () => {
    const empty = render(<TurnReply messageId="m36" segments={[]} streaming={false} ctx={CTX} />)
    expect(statusLine(empty.container)).toBeNull()
    empty.unmount()
    const thought = render(<TurnReply messageId="m37" segments={[thinking('想', true)]} streaming={false} ctx={CTX} />)
    expect(statusLine(thought.container)).toBeNull()
  })

  it('系统消息(压缩折痕)不挂状态行,也没有外层折叠条', () => {
    const compact: SegmentModel = {
      kind: 'compact',
      marker: { kind: 'compact', summary: '压过了' } as never,
    }
    const { container } = render(
      <TurnReply messageId="m6" segments={[compact]} streaming ctx={CTX} groupable={false} />,
    )
    expect(statusLine(container)).toBeNull()
    expect(screen.queryByTestId('turn-process')).toBeNull()
    expect(container.textContent).toContain('正在压缩上下文')
  })
})

describe('思考段一直不画', () => {
  it('流式期间与收场之后都不画思考段,回答照旧', () => {
    const view = render(<TurnReply messageId="m16" segments={[thinking(), answer()]} streaming ctx={CTX} />)
    expect(view.container.querySelector('[data-testid="chat-thought"]')).toBeNull()
    view.rerender(<TurnReply messageId="m16" segments={[thinking(), answer()]} streaming={false} ctx={CTX} />)
    expect(view.container.querySelector('[data-testid="chat-thought"]')).toBeNull()
    expect(screen.queryByTestId('turn-process')).toBeNull()
    expect(view.container.textContent).toContain('答')
  })
})

describe('按先后露出:上一段没放完,后面的不抢跑', () => {
  const advance = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  const reply = (segments: SegmentModel[], streaming = true) => (
    <TurnReply messageId="seq" segments={segments} streaming={streaming} ctx={CTX} />
  )
  const SAY = '我先看一下登录页的鉴权分支,再跑一遍相关测试。'

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    document.documentElement.removeAttribute('data-motion-tier')
  })

  it('第一个字露出来之前等待行一直在,露出来就换手', () => {
    const { container, rerender } = render(reply([]))
    expect(statusText(statusLine(container)!)).toBe('等待响应')
    rerender(reply(assembled('seq', [text(SAY)], true)))
    expect(statusLine(container)).not.toBeNull()
    expect(container.querySelector('p')).toBeNull()
    advance(300)
    expect(statusLine(container)).toBeNull()
    expect(SAY.startsWith(container.querySelector('p')!.textContent!)).toBe(true)
  })

  it('工具在上一句放完之后才出现,而且出现之后不再收回', () => {
    const { container, rerender } = render(reply([]))
    rerender(reply(assembled('seq', [text(SAY)], true)))
    advance(100)
    const withTool = assembled('seq', [text(SAY), tool('c1', 'executing')], true)
    rerender(reply(withTool))
    expect(heads(container)).toHaveLength(0)
    advance(400)
    expect(container.querySelector('p')!.textContent).toBe(SAY)
    expect(heads(container)).toHaveLength(1)
    rerender(reply(assembled('seq', [text(`${SAY}还有一句。`), tool('c1', 'executing')], true)))
    expect(heads(container)).toHaveLength(1)
  })

  it('打开一条正在写的消息:已有的字当场全在,不从头重放', () => {
    const { container } = render(reply(assembled('seq', [text(SAY), tool('c1', 'executing')], true)))
    expect(container.querySelector('p')!.textContent).toBe(SAY)
    expect(heads(container)).toHaveLength(1)
  })

  it('动效档「无」:不压着任何东西', () => {
    document.documentElement.setAttribute('data-motion-tier', 'none')
    const { container, rerender } = render(reply([]))
    rerender(reply(assembled('seq', [text(SAY), tool('c1', 'executing')], true)))
    expect(container.querySelector('p')!.textContent).toBe(SAY)
    expect(heads(container)).toHaveLength(1)
  })
})
