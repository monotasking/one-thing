import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InlineAction } from '../InlineAction'

afterEach(() => vi.restoreAllMocks())

describe('InlineAction', () => {
  it('不是 button 元素:长文字才能跟着正文折行', () => {
    render(<InlineAction>文</InlineAction>)
    const action = screen.getByRole('button')
    expect(action.tagName).toBe('SPAN')
    expect(action.tabIndex).toBe(0)
  })

  it('点击、回车、空格都触发一次,别的键不触发', () => {
    const onClick = vi.fn()
    render(<InlineAction onClick={onClick}>文</InlineAction>)
    const action = screen.getByRole('button')
    fireEvent.click(action, { detail: 1 })
    fireEvent.keyDown(action, { key: 'Enter' })
    fireEvent.keyDown(action, { key: ' ' })
    fireEvent.keyDown(action, { key: 'a' })
    expect(onClick).toHaveBeenCalledTimes(3)
  })

  it('拖选里面的文字不算点击', () => {
    const onClick = vi.fn()
    render(<InlineAction onClick={onClick}>https://a.com</InlineAction>)
    const action = screen.getByRole('button')
    vi.spyOn(window, 'getSelection').mockReturnValue({ isCollapsed: false } as Selection)
    fireEvent.click(action, { detail: 1 })
    expect(onClick).not.toHaveBeenCalled()
  })
})
