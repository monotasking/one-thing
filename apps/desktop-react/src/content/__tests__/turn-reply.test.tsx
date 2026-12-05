import { fireEvent, render, screen } from '@testing-library/react'
import { useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BlockCtx } from '../blocks/registry'
import type { BlockModel } from '../model/blocks'
import type { SegmentModel } from '../model/segments'
import { useStageStore } from '../../stage/store'
import type { ProjectedMessage } from '../../data/chat-view-types'
import { assembleMessage } from '../assemble'
import { GeometryReportContext } from '../geometry-report'
import type { GeometryReport } from '../geometry-report'
import { TurnReply } from '../message/TurnReply'
import { hasWorkSegment, splitTurnSegments } from '../message/turn-split'

/**
 * 一轮回复的排布(working group 设计 A)。
 *
 * 外层「Working / Process」折叠条已退役:这里只把段按时间序摆出来,折叠由 working
 * group 自己的头行负责。这一层钉两件事:
 *  ① 分界只读段表(`prose`)—— 加一种新段不用改它;
 *  ② 屏上**不再有** `turn-process`,所有段都直接画出来。
 */

const CTX: BlockCtx = { messageId: 'm1', streaming: false, sessionId: 's1' }

const ANSWER: BlockModel = { kind: 'paragraph', inline: [{ type: 'text', text: '答' }] }

function thinking(preview = '想'): SegmentModel {
  return { kind: 'thinking', blocks: [], tail: '', live: false, thinking: false, preview, latest: preview }
}

function answer(): SegmentModel {
  return { kind: 'rich-text', blocks: [ANSWER], offsets: [0] }
}

function image(): SegmentModel {
  return { kind: 'image', blob: { hash: 'h', bytes: 1 } }
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

function readCall(id: string) {
  return {
    id,
    toolId: 'read',
    toolName: 'read',
    arguments: { path: `${id}.txt` },
    status: 'completed',
    timestamp: Date.now(),
  }
}

function assembled(id: string, parts: readonly Record<string, unknown>[]): SegmentModel[] {
  const calls = parts.flatMap((part) => (part.type === 'tool-call' ? (part.toolCalls as unknown[]) : []))
  return assembleMessage({
    id,
    role: 'assistant',
    content: '',
    timestamp: Date.now(),
    contentParts: parts,
    toolCalls: calls,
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

describe('分界:最终回答是最后一段,其余进过程区', () => {
  it('思考 + 回答 → 思考在过程区、回答单独留下', () => {
    const split = splitTurnSegments([thinking(), answer()])
    expect(split.process.map((s) => s.kind)).toEqual(['thinking'])
    expect(split.final.map((s) => s.kind)).toEqual(['rich-text'])
    expect(hasWorkSegment(split.process)).toBe(true)
  })

  it('只有一段回答(最常见的问答)→ 过程区是空的,屏上不多一行', () => {
    const split = splitTurnSegments([answer()])
    expect(split.process).toEqual([])
    expect(split.final).toHaveLength(1)
  })

  it('还没开始回答(只有思考)→ 全都留在过程区,没有最终回答', () => {
    const split = splitTurnSegments([thinking()])
    expect(split.process).toHaveLength(1)
    expect(split.final).toEqual([])
  })

  it('最后一段不是正文(还在跑工具)→ 没有最终回答,一件都不许落在外头', () => {
    expect(splitTurnSegments([answer(), thinking('还在想')]).final).toEqual([])
  })

  it('判据只读段表那格 `prose`:图片自己算回答,所以「图片 + 说明」不会被折起来', () => {
    expect(hasWorkSegment([image()])).toBe(false)
    expect(hasWorkSegment([thinking()])).toBe(true)
  })
})

describe('正文把 working group 里的工具切成几张表', () => {
  it('正文画在两张工具表中间,三者都在折叠条与终点标记之间,最后那段回答在终点之后', () => {
    const segments = assembled('m9', [
      { type: 'tool-call', toolCalls: [readCall('c1')], turnIndex: 0 },
      { type: 'text', content: '先看完了这个', turnIndex: 1 },
      { type: 'tool-call', toolCalls: [readCall('c2')], turnIndex: 1 },
      { type: 'text', content: '结论', turnIndex: 2 },
    ])
    const { container } = render(
      <TurnReply messageId="m9" segments={segments} streaming={false} startedAt={Date.now() - 5_000} ctx={CTX} />,
    )
    const head = container.querySelector('[data-working-group]')!
    const end = container.querySelector('[data-turn-fold-end]')!
    const cards = container.querySelectorAll('[data-tool-card]')
    expect(cards).toHaveLength(2)
    const commentary = paragraph(container, '先看完了这个')
    const answerText = paragraph(container, '结论')
    for (const el of [head, cards[0], commentary, cards[1], end, answerText]) expect(el.parentElement).toBe(container)
    expect(follows(head, cards[0])).toBe(true)
    expect(follows(cards[0], commentary)).toBe(true)
    expect(follows(commentary, cards[1])).toBe(true)
    expect(follows(cards[1], end)).toBe(true)
    expect(follows(end, answerText)).toBe(true)
  })
})

const parts = [
  { type: 'tool-call', toolCalls: [readCall('c1')], turnIndex: 0 },
  { type: 'text', content: '结论', turnIndex: 1 },
]

describe('收场只挪终点标记、换折叠条的开合属性,一个段节点都不搬', () => {
  it('流式结束那一下,回答与折叠条还是原来那两个 DOM 节点,折叠条从开着变成合着', () => {
    const segments = assembled('m10', parts)
    const startedAt = Date.now() - 5_000
    const view = render(<TurnReply messageId="m10" segments={segments} streaming startedAt={startedAt} ctx={CTX} />)
    const head = view.container.querySelector('[data-working-group]')!
    const answerText = paragraph(view.container, '结论')
    expect(head.hasAttribute('data-open')).toBe(true)
    view.rerender(<TurnReply messageId="m10" segments={segments} streaming={false} startedAt={startedAt} ctx={CTX} />)
    expect(view.container.querySelector('[data-working-group]')).toBe(head)
    expect(paragraph(view.container, '结论')).toBe(answerText)
    expect(head.hasAttribute('data-open')).toBe(false)
    expect(answerText.previousElementSibling?.hasAttribute('data-turn-fold-end')).toBe(true)
  })

  it('中途说明后面又来了工具,那段说明从终点之后挪到终点之前,节点本身不换', () => {
    const startedAt = Date.now()
    const before = assembled('m11', parts)
    const view = render(<TurnReply messageId="m11" segments={before} streaming startedAt={startedAt} ctx={CTX} />)
    const note = paragraph(view.container, '结论')
    expect(follows(view.container.querySelector('[data-turn-fold-end]')!, note)).toBe(true)
    const after = assembled('m11', [...parts, { type: 'tool-call', toolCalls: [readCall('c2')], turnIndex: 1 }])
    view.rerender(<TurnReply messageId="m11" segments={after} streaming startedAt={startedAt} ctx={CTX} />)
    expect(paragraph(view.container, '结论')).toBe(note)
    expect(follows(note, view.container.querySelector('[data-turn-fold-end]')!)).toBe(true)
  })

  it('收场时没有回答(最后一件还是工具),折叠条留着开着', () => {
    const segments = assembled('m12', [{ type: 'tool-call', toolCalls: [readCall('c1')], turnIndex: 0 }])
    const startedAt = Date.now()
    const view = render(<TurnReply messageId="m12" segments={segments} streaming startedAt={startedAt} ctx={CTX} />)
    view.rerender(<TurnReply messageId="m12" segments={segments} streaming={false} startedAt={startedAt} ctx={CTX} />)
    expect(view.container.querySelector('[data-working-group]')?.hasAttribute('data-open')).toBe(true)
  })

  it('流式中人亲手开合过,收场时不再自动收起', () => {
    const segments = assembled('m13', parts)
    const startedAt = Date.now()
    const view = render(<TurnReply messageId="m13" segments={segments} streaming startedAt={startedAt} ctx={CTX} />)
    const trigger = view.container.querySelector('[data-working-group] [role="button"]')!
    fireEvent.click(trigger)
    fireEvent.click(trigger)
    view.rerender(<TurnReply messageId="m13" segments={segments} streaming={false} startedAt={startedAt} ctx={CTX} />)
    expect(view.container.querySelector('[data-working-group]')?.hasAttribute('data-open')).toBe(true)
  })

  it('历史里的工具轮一打开就是合着的,点一下才展开', () => {
    const segments = assembled('m14', parts)
    const { container } = render(
      <TurnReply messageId="m14" segments={segments} streaming={false} startedAt={Date.now()} ctx={CTX} />,
    )
    const head = container.querySelector('[data-working-group]')!
    expect(head.hasAttribute('data-open')).toBe(false)
    fireEvent.click(head.querySelector('[role="button"]')!)
    expect(head.hasAttribute('data-open')).toBe(true)
  })
})

describe('收场收起时,正在读的那一块留在屏上原位', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('回答第一段跨在视口上缘时,钉住的是它后面整块在视口里的那一段,并把 scrollTop 收回折起来的那一截高', () => {
    const calls: unknown[][] = []
    const report: GeometryReport = {
      toggle: (change) => {
        calls.push(['toggle', change.el, change.height])
        return change.open
      },
      jump: (change) => {
        calls.push(['jump', change.top])
      },
    }
    const startedAt = Date.now()
    const segments = assembled('m21', [
      { type: 'tool-call', toolCalls: [readCall('c1')], turnIndex: 0 },
      { type: 'text', content: '第一段\n\n第二段', turnIndex: 0 },
    ])
    const tree = (streaming: boolean) => (
      <GeometryReportContext.Provider value={report}>
        <div data-follow="pinned" data-testid="port">
          <TurnReply messageId="m21" segments={segments} streaming={streaming} startedAt={startedAt} ctx={CTX} />
        </div>
      </GeometryReportContext.Provider>
    )
    const view = render(tree(true))
    const port = screen.getByTestId('port')
    port.scrollTop = 1000
    const rects = new Map<Element, { top: number; bottom: number }>([
      [port, { top: 0, bottom: 600 }],
      [view.container.querySelector('[data-working-group]')!, { top: -400, bottom: -370 }],
      [view.container.querySelector('[data-tool-card]')!, { top: -360, bottom: -110 }],
      [view.container.querySelector('[data-turn-fold-end]')!, { top: -100, bottom: -100 }],
      [paragraph(view.container, '第一段'), { top: -80, bottom: 300 }],
      [paragraph(view.container, '第二段'), { top: 320, bottom: 400 }],
    ])
    const rectOf = (el: Element) => {
      const box = rects.get(el) ?? { top: 0, bottom: 0 }
      return { ...box, left: 0, right: 0, x: 0, y: box.top, width: 0, height: box.bottom - box.top, toJSON: () => box } as DOMRect
    }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return rectOf(this)
    })
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return (rects.has(this) ? [rectOf(this)] : []) as unknown as DOMRectList
    })
    view.rerender(tree(false))
    expect(calls).toEqual([
      ['toggle', paragraph(view.container, '第二段'), 270],
      ['jump', 730],
    ])
    expect(view.container.querySelector('[data-working-group]')!.hasAttribute('data-open')).toBe(false)
  })
})

describe('没有活干的一轮:流式期间有折叠条,收场后它让位', () => {
  it('纯问答发出去时有折叠条,第一个字一到它就让位,回答从此是同一个节点', () => {
    const startedAt = Date.now()
    const view = render(<TurnReply messageId="m15" segments={[]} streaming startedAt={startedAt} ctx={CTX} />)
    expect(view.container.querySelector('[data-working-group]')).not.toBeNull()
    view.rerender(<TurnReply messageId="m15" segments={[answer()]} streaming startedAt={startedAt} ctx={CTX} />)
    expect(view.container.querySelector('[data-working-group]')).toBeNull()
    const answerText = paragraph(view.container, '答')
    view.rerender(
      <TurnReply messageId="m15" segments={[answer()]} streaming={false} startedAt={startedAt} ctx={CTX} />,
    )
    expect(view.container.querySelector('[data-working-group]')).toBeNull()
    expect(paragraph(view.container, '答')).toBe(answerText)
  })

  it('纯问答第一个字到达的那一次提交里折叠条就已经不在,外层的 layout effect 看到的是收好之后的样子', () => {
    const seen: boolean[] = []
    function Outer({ segments }: { segments: SegmentModel[] }) {
      const ref = useRef<HTMLDivElement>(null)
      useLayoutEffect(() => {
        seen.push(ref.current?.querySelector('[data-working-group]') != null)
      })
      return (
        <div ref={ref}>
          <TurnReply messageId="m19" segments={segments} streaming startedAt={Date.now()} ctx={CTX} />
        </div>
      )
    }
    const view = render(<Outer segments={[]} />)
    view.rerender(<Outer segments={[answer()]} />)
    expect(seen).toEqual([true, false])
  })

  it('先说话后调工具:折叠条回到头上,那段话进折叠区,节点不换', () => {
    const startedAt = Date.now()
    const first = assembled('m18', [{ type: 'text', content: '我先看看', turnIndex: 0 }])
    const view = render(<TurnReply messageId="m18" segments={first} streaming startedAt={startedAt} ctx={CTX} />)
    const note = paragraph(view.container, '我先看看')
    expect(view.container.querySelector('[data-working-group]')).toBeNull()
    const later = assembled('m18', [
      { type: 'text', content: '我先看看', turnIndex: 0 },
      { type: 'tool-call', toolCalls: [readCall('c1')], turnIndex: 0 },
    ])
    view.rerender(<TurnReply messageId="m18" segments={later} streaming startedAt={startedAt} ctx={CTX} />)
    const head = view.container.querySelector('[data-working-group]')!
    expect(head).not.toBeNull()
    expect(paragraph(view.container, '我先看看')).toBe(note)
    expect(follows(head, note)).toBe(true)
    expect(follows(note, view.container.querySelector('[data-turn-fold-end]')!)).toBe(true)
  })

  it('思考只在折叠条上报状态:流式期间与收场让位之后都不画思考段', () => {
    const startedAt = Date.now()
    const view = render(
      <TurnReply messageId="m16" segments={[thinking(), answer()]} streaming startedAt={startedAt} ctx={CTX} />,
    )
    expect(view.container.querySelector('[data-testid="chat-thought"]')).toBeNull()
    view.rerender(
      <TurnReply messageId="m16" segments={[thinking(), answer()]} streaming={false} startedAt={startedAt} ctx={CTX} />,
    )
    expect(view.container.querySelector('[data-working-group]')).toBeNull()
    expect(view.container.querySelector('[data-testid="chat-thought"]')).toBeNull()
    expect(view.container.textContent).toContain('答')
  })

  it('工具轮里的思考段一直不画,只有折叠条在报状态', () => {
    const segments = [thinking(), ...assembled('m17', parts)]
    const { container } = render(
      <TurnReply messageId="m17" segments={segments} streaming={false} startedAt={Date.now()} ctx={CTX} />,
    )
    expect(container.querySelector('[data-working-group]')).not.toBeNull()
    expect(container.querySelector('[data-testid="chat-thought"]')).toBeNull()
  })
})

describe('外层折叠条已退役:段直接画,没有「Working / Process」', () => {
  it('旧消息也不再画外层折叠条,回答照旧', () => {
    const { container } = render(
      <TurnReply
        messageId="m1"
        segments={[thinking(), answer()]}
        streaming={false}
        startedAt={Date.now() - 60_000}
        ctx={CTX}
      />,
    )
    expect(screen.queryByTestId('turn-process')).toBeNull()
    expect(container.querySelector('[data-process-head]')).toBeNull()
    expect(container.textContent).toContain('答')
  })

  it('正在跑 / 收场后都没有外层折叠条,也没有终点标记', () => {
    const startedAt = Date.now() - 5_000
    const view = render(
      <TurnReply messageId="m2" segments={[thinking(), answer()]} streaming startedAt={startedAt} ctx={CTX} />,
    )
    expect(screen.queryByTestId('turn-process')).toBeNull()
    expect(view.container.querySelector('[data-process-end]')).toBeNull()
    view.rerender(
      <TurnReply messageId="m2" segments={[thinking(), answer()]} streaming={false} startedAt={startedAt} ctx={CTX} />,
    )
    expect(screen.queryByTestId('turn-process')).toBeNull()
    expect(view.container.textContent).toContain('答')
  })

  it('一条从头到尾只有正文的消息:段原样摆着', () => {
    const { container } = render(
      <TurnReply messageId="m5" segments={[answer()]} streaming={false} startedAt={Date.now()} ctx={CTX} />,
    )
    expect(screen.queryByTestId('turn-process')).toBeNull()
    expect(container.textContent).toContain('答')
  })

  it('系统消息(压缩折痕)照旧直接画,没有外层折叠条', () => {
    const compact: SegmentModel = {
      kind: 'compact',
      marker: { kind: 'compact', summary: '压过了' } as never,
    }
    const { container } = render(
      <TurnReply
        messageId="m6"
        segments={[compact]}
        streaming={false}
        startedAt={Date.now()}
        ctx={CTX}
        groupable={false}
      />,
    )
    expect(screen.queryByTestId('turn-process')).toBeNull()
    expect(container.textContent).toContain('正在压缩上下文')
  })
})
