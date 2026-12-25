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
    const { container } = render(<AttentionCard items={[]} total={0} currentId={null} t={t} onEnter={() => {}} />)
    expect(container.innerHTML).toBe('')
  })

  it('每条一颗按钮:标题、时间、状态那句话;点它进那条会话', () => {
    const onEnter = vi.fn()
    render(<AttentionCard items={ITEMS} total={7} currentId="c" t={t} onEnter={onEnter} />)
    expect(screen.getByRole('heading', { name: 'sessionSidebar.attention' })).toBeTruthy()
    // 标题旁报的是总数(卡片最多列五条,其余仍在列表里)。
    expect(screen.getByText('7')).toBeTruthy()
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.dataset.kind)).toEqual(['permission', 'failed', 'running'])
    expect(buttons[0]?.textContent).toContain('sessionPreview.statePermission')
    expect(buttons[2]?.getAttribute('aria-current')).toBe('true')
    fireEvent.click(buttons[1]!)
    expect(onEnter).toHaveBeenCalledWith('b')
  })
})
