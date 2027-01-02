import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PendingTitle } from '../PendingTitle'

const at = (pending: boolean, text = '导出乱码') => (
  <PendingTitle pending={pending} pendingLabel="正在起标题">{text}</PendingTitle>
)

describe('PendingTitle', () => {
  it('标题没到:只有骨架条,读屏念得出在等什么,占位文字不上屏', () => {
    const { container } = render(at(true, '这个会话'))
    expect(container.querySelector('[data-title-pending]')).not.toBeNull()
    expect(screen.getByRole('img', { name: '正在起标题' })).toBeTruthy()
    expect(container.textContent).toBe('')
  })

  it('标题到了:扫出来一次,扫完只剩字', () => {
    const { container, rerender } = render(at(true))
    rerender(at(false))
    expect(container.querySelector('[data-title-arriving]')).not.toBeNull()
    expect(container.textContent).toBe('导出乱码')
    fireEvent.animationEnd(screen.getByText('导出乱码'))
    expect(container.innerHTML).toBe('导出乱码')
    rerender(at(false, '改过的名字'))
    expect(container.innerHTML).toBe('改过的名字')
  })

  it('一开始就有标题的不播动画', () => {
    const { container } = render(at(false))
    expect(container.innerHTML).toBe('导出乱码')
  })
})
