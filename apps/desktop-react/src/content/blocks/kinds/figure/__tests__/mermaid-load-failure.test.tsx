import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { BlockView } from '../../../BlockView'
import type { BlockCtx } from '../../../registry'
import { clearFigureCacheForTest } from '../registry'
import { resetMermaidForTest } from '../mermaid'
import { useStageStore } from '../../../../../stage/store'

vi.mock('mermaid', async () => {
  throw new Error('Failed to fetch dynamically imported module')
})

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  clearFigureCacheForTest()
  resetMermaidForTest()
})

const ctx: BlockCtx = { messageId: 'm1', streaming: false }

describe('mermaid 拉不到', () => {
  it('降级到源码可见 + 一行说明,说的是运行时的原话', async () => {
    const { container } = render(
      <BlockView block={{ kind: 'figure', figKind: 'mermaid', source: 'graph TD\nA-->B' }} ctx={ctx} />,
    )
    await act(async () => undefined)
    expect(screen.getByText('这张图没画出来')).toBeTruthy()
    expect(container.querySelector('[class*="failureReason"]')?.textContent).toBeTruthy()
    expect(container.textContent).toContain('graph TD')
    expect(container.querySelector('[class*="canvas"]')).toBeNull()
  })

  it('拉失败不记账:下一张图会再试一次(一次抖动不该让这台永远没有图)', async () => {
    render(<BlockView block={{ kind: 'figure', figKind: 'mermaid', source: 'graph TD\nA' }} ctx={ctx} />)
    await act(async () => undefined)

    render(<BlockView block={{ kind: 'figure', figKind: 'mermaid', source: 'graph TD\nB' }} ctx={ctx} />)
    await act(async () => undefined)

    expect(screen.getAllByText('这张图没画出来')).toHaveLength(2)
  })
})
