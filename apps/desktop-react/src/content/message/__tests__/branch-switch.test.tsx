import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../../../i18n'


const chat = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}))

vi.mock('../../../data/chat-source', () => ({
  useChatSourceOf: (_sessionId: string, select: (state: Record<string, unknown>) => unknown) => select(chat.state),
  selectEngineBusy: (state: Record<string, unknown>) => state.activeMessageId !== undefined,
}))

const { BranchSwitch } = await import('../BranchSwitch')
const { MessageActions } = await import('../MessageActions')

describe('分叉那条用户消息下的「‹ 2 / 3 ›」', () => {
  beforeEach(() => {
    chat.state = { showBranch: vi.fn() }
  })

  it('读数是「此刻第几条 / 一共几条」,组的可访问名说同一句', () => {
    render(<BranchSwitch sessionId="s" branches={{ index: 1, ids: ['main', 'b1', 'b2'] }} />)
    expect(screen.getByText('2 / 3')).toBeTruthy()
    expect(screen.getByRole('group', { name: t('chat.branch.label', { n: 2, total: 3 }) })).toBeTruthy()
  })

  it('点「上一个」「下一个」交给 showBranch 的是相邻那条分支的 id', () => {
    render(<BranchSwitch sessionId="s" branches={{ index: 1, ids: ['main', 'b1', 'b2'] }} />)
    fireEvent.click(screen.getByRole('button', { name: t('chat.branch.prev') }))
    fireEvent.click(screen.getByRole('button', { name: t('chat.branch.next') }))
    expect((chat.state.showBranch as ReturnType<typeof vi.fn>).mock.calls).toEqual([['main'], ['b2']])
  })

  it('到头那一颗灰着(不绕回):第一条时「上一个」灰,最后一条时「下一个」灰', () => {
    const { rerender } = render(<BranchSwitch sessionId="s" branches={{ index: 0, ids: ['main', 'b1'] }} />)
    expect((screen.getByRole('button', { name: t('chat.branch.prev') }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: t('chat.branch.next') }) as HTMLButtonElement).disabled).toBe(false)
    rerender(<BranchSwitch sessionId="s" branches={{ index: 1, ids: ['main', 'b1'] }} />)
    expect((screen.getByRole('button', { name: t('chat.branch.prev') }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: t('chat.branch.next') }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('机器交不出 showBranch(旧后端)时两颗都灰', () => {
    chat.state = {}
    render(<BranchSwitch sessionId="s" branches={{ index: 0, ids: ['main', 'b1'] }} />)
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('动作行里「重试」那一颗', () => {
  it('缺省照旧画;带渠道的会话(retryHidden)整个不画,复制照旧在', () => {
    chat.state = { regenerate: vi.fn(() => true) }
    const { unmount } = render(<MessageActions sessionId="s" messageId="r1" text="x" />)
    expect(screen.queryByTestId('chat-action-retry')).toBeTruthy()
    unmount()
    chat.state = { regenerate: vi.fn(() => true), retryHidden: true }
    render(<MessageActions sessionId="s" messageId="r1" text="x" />)
    expect(screen.queryByTestId('chat-action-retry')).toBeNull()
    expect(screen.queryByTestId('chat-action-copy')).toBeTruthy()
  })
})
