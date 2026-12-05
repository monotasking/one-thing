import { describe, expect, it } from 'vitest'
import { act, render } from '@testing-library/react'
import type { InlineNode } from '../../../model/inline'
import { InlineRun } from '../InlineRun'
import { StreamingReveal } from '../StreamingReveal'

/**
 * **逐词淡入的开关**(2026-11-28,正本 `docs/streaming-text-2026-11.md` §2)。
 *
 * 两条契约:
 *  ① 不淡入时行内树与从前逐字相同 —— 文字节点是字符串,没有多出来的 span;
 *  ② 淡入时按词包 span,`animationend` 之后 class 被摘掉,再渲染也不会写回来
 *     (那是「已经播过一遍」的可见证据,也是不重播的全部机制)。
 */

const paragraph = (text: string): InlineNode[] => [{ type: 'text', text }]

describe('开关', () => {
  it('provider 缺席 = 不淡入:文字节点还是字符串,零 span', () => {
    const { container } = render(<InlineRun nodes={paragraph('Hello world')} />)
    expect(container.querySelectorAll('span')).toHaveLength(0)
    expect(container.textContent).toBe('Hello world')
  })

  it('active=false 与缺席逐字相同', () => {
    const { container } = render(
      <StreamingReveal active={false}>
        <InlineRun nodes={paragraph('Hello world')} />
      </StreamingReveal>,
    )
    expect(container.querySelectorAll('span')).toHaveLength(0)
  })

  it('active=true:按词包 span,拼回去等于原文', () => {
    const { container } = render(
      <StreamingReveal active>
        <InlineRun nodes={paragraph('Hello, world')} />
      </StreamingReveal>,
    )
    const spans = [...container.querySelectorAll('span')]
    expect(spans.map((s) => s.textContent)).toEqual(['Hello, ', 'world'])
    expect(container.textContent).toBe('Hello, world')
  })
})

describe('播完就摘 class', () => {
  it('animationend 之后 class 被摘掉,重渲染也不写回来', () => {
    const { container, rerender } = render(
      <StreamingReveal active>
        <InlineRun nodes={paragraph('一个 词')} />
      </StreamingReveal>,
    )
    const spans = [...container.querySelectorAll('span')]
    expect(spans.length).toBeGreaterThan(0)
    const first = spans[0]!
    expect(first.className).not.toBe('')

    act(() => {
      first.dispatchEvent(new Event('animationend', { bubbles: true }))
    })
    expect(first.className).toBe('')

    rerender(
      <StreamingReveal active>
        <InlineRun nodes={paragraph('一个 词')} />
      </StreamingReveal>,
    )
    // 同一个节点(class 的 prop 没变,React 不会把 DOM 上被摘掉的类名写回来)。
    expect(container.querySelector('span')).toBe(first)
    expect(first.className).toBe('')
  })
})
