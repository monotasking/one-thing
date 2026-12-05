import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import type { BlockCtx } from '../../blocks/registry'
import type { SegmentModel } from '../../model/segments'
import { SegmentView } from '../../SegmentView'
import { markdownToFrame } from '../../assemble/markdown'

/**
 * **流式正文的节奏缓冲接在渲染层**(2026-11-28,正本 `docs/streaming-text-2026-11.md`)。
 *
 * 单元账(多少字、多久)在 `content/text/__tests__/pace-buffer.test.ts`;这里验接线:
 *  ① 文本长大了,屏幕**不是**当场换全文 —— 缓冲器先放一个前缀;
 *  ② 排空之后前缀等于全文;
 *  ③ 落定那一帧换成解析好的块,`<p>` 还是同一个 DOM 节点(不重挂),词 span 全撤。
 */

const ctx: BlockCtx = { messageId: 'm', streaming: true }
const KEY = 'm:0:rich-text'

const liveModel = (text: string): SegmentModel => ({
  kind: 'rich-text',
  blocks: [],
  offsets: [],
  live: true,
  text,
})

const settledModel = (text: string): SegmentModel => ({
  kind: 'rich-text',
  ...markdownToFrame('settle#0', text, false),
})

const TEXT = '流式输出的文字会一个字一个字地出现。'

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  })
})

afterEach(() => {
  vi.useRealTimers()
  document.documentElement.removeAttribute('data-motion-tier')
})

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('缓冲接到渲染层', () => {
  it('一次到齐的文字先上一个前缀,排空之后等于全文', () => {
    const { container, rerender } = render(
      <SegmentView segment={liveModel('')} segmentKey={KEY} ctx={ctx} />,
    )
    // 空文本不成段,屏幕上什么都没有。
    expect(container.textContent).toBe('')

    rerender(<SegmentView segment={liveModel(TEXT)} segmentKey={KEY} ctx={ctx} />)
    // 到达当拍不放字 —— 屏幕上是空的一个前缀。
    expect(container.textContent).toBe('')

    advance(120)
    const early = container.textContent ?? ''
    expect(early.length).toBeGreaterThan(0)
    expect(early.length).toBeLessThan(TEXT.length)
    expect(TEXT.startsWith(early)).toBe(true)

    advance(5000)
    expect(container.textContent).toBe(TEXT)
  })

  it('StrictMode 的「假卸载 → 再挂载」不会让缓冲从此哑掉', () => {
    const view = (text: string) => (
      <StrictMode>
        <SegmentView segment={liveModel(text)} segmentKey={KEY} ctx={ctx} />
      </StrictMode>
    )
    const { container, rerender } = render(view(''))
    rerender(view(TEXT))
    advance(120)
    const early = container.textContent ?? ''
    expect(early.length).toBeGreaterThan(0)
    expect(TEXT.startsWith(early)).toBe(true)
    advance(5000)
    expect(container.textContent).toBe(TEXT)
  })

  it('动效档「无」:不缓冲、不包 span,到达即全文', () => {
    document.documentElement.setAttribute('data-motion-tier', 'none')
    const { container, rerender } = render(
      <SegmentView segment={liveModel('')} segmentKey={KEY} ctx={ctx} />,
    )
    rerender(<SegmentView segment={liveModel(TEXT)} segmentKey={KEY} ctx={ctx} />)
    // 一个字都没扣:同一个渲染帧里就是全文。
    expect(container.textContent).toBe(TEXT)
    expect(container.querySelectorAll('span')).toHaveLength(0)
  })

  it('落定:同一个 <p>,换的是块来源;逐词 span 全部撤掉', () => {
    const { container, rerender } = render(
      <SegmentView segment={liveModel('')} segmentKey={KEY} ctx={ctx} />,
    )
    rerender(<SegmentView segment={liveModel(TEXT)} segmentKey={KEY} ctx={ctx} />)
    advance(5000)
    const paragraph = container.querySelector('p')
    expect(paragraph).not.toBeNull()
    // 流式期文字节点被包成词 span(淡入的单位)。
    expect(container.querySelectorAll('span').length).toBeGreaterThan(1)

    rerender(<SegmentView segment={settledModel(TEXT)} segmentKey={KEY} ctx={ctx} />)
    expect(container.textContent).toBe(TEXT)
    // 同一个 <p> —— 落定不重挂(收尾那一帧不该把已经画好的字抖一下)。
    expect(container.querySelector('p')).toBe(paragraph)
    // 不淡入了,不再有词 span。
    expect(container.querySelectorAll('span')).toHaveLength(0)
  })
})
