import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import type { BlockCtx } from '../../blocks/registry'
import type { SegmentModel } from '../../model/segments'
import { SegmentView } from '../../SegmentView'
import { markdownToFrame } from '../../assemble/markdown'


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
  text,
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
    expect(container.textContent).toBe('')

    rerender(<SegmentView segment={liveModel(TEXT)} segmentKey={KEY} ctx={ctx} />)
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
    expect(container.querySelectorAll('span').length).toBeGreaterThan(1)

    rerender(<SegmentView segment={settledModel(TEXT)} segmentKey={KEY} ctx={ctx} />)
    expect(container.textContent).toBe(TEXT)
    expect(container.querySelector('p')).toBe(paragraph)
    advance(600)
    expect(container.textContent).toBe(TEXT)
    expect(container.querySelector('p')).toBe(paragraph)
    expect(container.querySelectorAll('span')).toHaveLength(0)
  })

  it('消息结束时还没露完的字继续放,三分之一秒内放完,不整段倒出', () => {
    const long = TEXT.repeat(6)
    const { container, rerender } = render(
      <SegmentView segment={liveModel('')} segmentKey={KEY} ctx={ctx} />,
    )
    rerender(<SegmentView segment={liveModel(long)} segmentKey={KEY} ctx={ctx} />)
    advance(120)
    rerender(<SegmentView segment={settledModel(long)} segmentKey={KEY} ctx={ctx} />)
    expect((container.textContent ?? '').length).toBeLessThan(long.length / 2)
    advance(340)
    expect(container.textContent).toBe(long)
  })
})
