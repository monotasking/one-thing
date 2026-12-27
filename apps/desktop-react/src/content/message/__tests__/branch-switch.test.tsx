import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../../../i18n'


const chat = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}))

vi.mock('../../../data/chat-source', () => ({
  useChatSourceOf: (_sessionId: string, select: (state: Record<string, unknown>) => unknown) => select(chat.state),
  selectEngineBusy: (state: Record<string, unknown>) => state.activeMessageId !== undefined,
  selectCurrentRunning: (state: { oldVersion?: { currentRunning: boolean }; activeMessageId?: string }) => state.oldVersion?.currentRunning ?? state.activeMessageId !== undefined,
}))

const { BranchSwitch } = await import('../BranchSwitch')
const { CompareCard } = await import('../CompareCard')
const { MessageActions } = await import('../MessageActions')
const { OldVersionBar } = await import('../OldVersionBar')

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

  it('翻到当前对话所在的那一格走 backToCurrent,不点名那条分支', () => {
    chat.state = { showBranch: vi.fn(), backToCurrent: vi.fn() }
    render(<BranchSwitch sessionId="s" branches={{ index: 0, ids: ['main', 'b1'], current: 1 }} />)
    fireEvent.click(screen.getByRole('button', { name: t('chat.branch.next') }))
    expect(chat.state.backToCurrent).toHaveBeenCalledTimes(1)
    expect(chat.state.showBranch).not.toHaveBeenCalled()
  })

  it('机器交不出 showBranch(旧后端)时两颗都灰', () => {
    chat.state = {}
    render(<BranchSwitch sessionId="s" branches={{ index: 0, ids: ['main', 'b1'] }} />)
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('输入框的位置:正在看旧版本', () => {
  const back = vi.fn()
  const restore = vi.fn(async () => true)
  beforeEach(() => {
    back.mockClear()
    restore.mockClear()
  })
  const bar = (patch: Record<string, unknown>) => {
    chat.state = { backToCurrent: back, restoreBranch: restore, ...patch }
    return render(<OldVersionBar sessionId="s" />)
  }

  it('一行字加两颗按钮:回到当前、恢复这一版(恢复的就是看着的这一版)', () => {
    bar({ oldVersion: { branchId: 'b1', currentRunning: false } })
    expect(screen.getByText(t('chat.version.viewing'))).toBeTruthy()
    expect(screen.queryByText(t('chat.version.running'))).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('chat.version.back') }))
    fireEvent.click(screen.getByRole('button', { name: t('chat.version.restore') }))
    expect(back).toHaveBeenCalledTimes(1)
    expect(restore.mock.calls).toEqual([['b1']])
  })

  it('当前对话正在运行:说出来,恢复灰着,回到当前照旧能点', () => {
    bar({ oldVersion: { branchId: 'b1', currentRunning: true } })
    expect(screen.getByText(t('chat.version.running'))).toBeTruthy()
    expect((screen.getByRole('button', { name: t('chat.version.restore') }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: t('chat.version.back') }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('没在看旧版本什么都不画;恢复在办时两颗都不能再点', () => {
    const { container, unmount } = bar({})
    expect(container.innerHTML).toBe('')
    unmount()
    bar({ oldVersion: { branchId: 'b1', currentRunning: false }, restoring: 'b1' })
    expect(screen.getAllByRole('button', { name: new RegExp(`${t('chat.version.back')}|${t('chat.version.restore')}`) }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true)
  })
})

describe('对比卡:选一个回答接着聊', () => {
  const run = {
    jobId: 'j1',
    status: 'completed' as const,
    verdict: null,
    entries: [
      { providerId: 'fake', modelId: 'a', branchId: 'b1', status: 'completed' as const },
      { providerId: 'fake', modelId: 'b', branchId: 'b2', status: 'completed' as const },
      { providerId: 'fake', modelId: 'c', branchId: 'b3', status: 'streaming' as const },
    ],
  }
  const use = (model: string) => screen.queryByRole('button', { name: t('chat.compare.useOf', { model }) }) as HTMLButtonElement | null

  it('答完的每一个都有「用这个」,点了就恢复那一版;还在答的、已经是当前的没有', () => {
    const restoreBranch = vi.fn(async () => true)
    chat.state = { showBranch: vi.fn(), restoreBranch }
    render(<CompareCard sessionId="s" run={run} branches={{ index: 1, ids: ['main', 'b1', 'b2', 'b3'], current: 1 }} />)
    expect(use('fake/a')).toBeNull()
    expect(use('fake/c')).toBeNull()
    expect(screen.getByText(t('chat.compare.entry.current'))).toBeTruthy()
    fireEvent.click(use('fake/b')!)
    expect(restoreBranch.mock.calls).toEqual([['b2']])
  })

  it('点那一行只是看;看着的那个写「正在看」;当前对话在跑时「用这个」灰着', () => {
    const showBranch = vi.fn()
    chat.state = { showBranch, restoreBranch: vi.fn(async () => true), oldVersion: { branchId: 'b2', currentRunning: true } }
    render(<CompareCard sessionId="s" run={run} branches={{ index: 2, ids: ['main', 'b1', 'b2', 'b3'], current: 0 }} />)
    fireEvent.click(screen.getByRole('button', { name: t('chat.compare.show', { model: 'fake/a' }) }))
    expect(showBranch.mock.calls).toEqual([['b1']])
    expect(screen.getByText(t('chat.compare.entry.viewing'))).toBeTruthy()
    expect(use('fake/b')!.disabled).toBe(true)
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

  it('看旧版本时不画重试,复制照旧在', () => {
    chat.state = { regenerate: vi.fn(() => true), oldVersion: { branchId: 'main', currentRunning: false } }
    render(<MessageActions sessionId="s" messageId="r1" text="x" />)
    expect(screen.queryByTestId('chat-action-retry')).toBeNull()
    expect(screen.queryByTestId('chat-action-copy')).toBeTruthy()
  })
})
