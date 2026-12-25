import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { TFn } from '../../i18n'
import { AttentionCard } from './AttentionCard'

/** 「需要你」卡片(2026-12-25 卡片分层)。 */

const t = ((key: string) => key) as unknown as TFn

const ITEMS = [
  { sessionId: 'a', kind: 'permission', title: 'OpenAI 伪装 API 调试插件', time: '2 分钟' },
  { sessionId: 'b', kind: 'failed', title: 'AI 流式文本匀速滚动', time: '18 分钟' },
  { sessionId: 'c', kind: 'running', title: '项目工作流程与数据流', time: '现在' },
] as const

describe('AttentionCard', () => {
  it('一条都没有就不在场,不画一张空卡片', () => {
    const { container } = render(<AttentionCard items={[]} total={0} t={t} onEnter={() => {}} />)
    expect(container.innerHTML).toBe('')
  })

  it('只有在跑的:不画「需要你」那张,只画在跑那张', () => {
    render(<AttentionCard items={[ITEMS[2]]} total={0} t={t} onEnter={() => {}} />)
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByTestId('session-running')).toBeTruthy()
  })

  it('每条一颗按钮:标题、时间、状态那句话;点它进那条会话', () => {
    const onEnter = vi.fn()
    render(<AttentionCard items={ITEMS} total={7} t={t} onEnter={onEnter} />)
    expect(screen.getByRole('heading', { name: 'sessionSidebar.attention' })).toBeTruthy()
    // 标题旁报的是总数(卡片最多列五条,其余仍在列表里)。
    expect(screen.getByText('7')).toBeTruthy()
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.dataset.kind)).toEqual(['permission', 'failed', 'running'])
    expect(buttons[0]?.textContent).toContain('sessionPreview.statePermission')
    // 在跑的那条在另一张小卡片里,行尾写「在跑」而不是时间;卡片里不铺选中底(选中只在列表里画)。
    expect(screen.getByTestId('session-running').contains(buttons[2]!)).toBe(true)
    expect(buttons[2]?.textContent).toContain('sessionSidebar.running')
    expect(buttons.some((b) => b.hasAttribute('aria-current'))).toBe(false)
    fireEvent.click(buttons[1]!)
    expect(onEnter).toHaveBeenCalledWith('b')
  })
})
