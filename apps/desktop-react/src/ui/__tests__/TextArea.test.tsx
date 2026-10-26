import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { TextArea } from '../TextArea'

describe('TextArea:受控、错误、禁用', () => {
  it('打字交出新值,自己不改显示', () => {
    const onValueChange = vi.fn()
    render(<TextArea value="a" onValueChange={onValueChange} aria-label="f" />)
    const el = screen.getByLabelText('f') as HTMLTextAreaElement
    fireEvent.change(el, { target: { value: 'ab' } })
    expect(onValueChange).toHaveBeenCalledWith('ab')
    expect(el.value).toBe('a')
  })

  it('invalid 上 aria-invalid、外框挂危险色的环;禁用落到原生元素与外框', () => {
    const { rerender } = render(<TextArea value="" onValueChange={() => {}} invalid aria-label="f" />)
    const el = screen.getByLabelText('f')
    expect(el.getAttribute('aria-invalid')).toBe('true')
    expect(el.parentElement?.getAttribute('data-focus-ring')).toBe('text')
    expect(el.parentElement?.getAttribute('data-focus-ring-tone')).toBe('danger')
    rerender(<TextArea value="" onValueChange={() => {}} disabled aria-label="f" />)
    expect((screen.getByLabelText('f') as HTMLTextAreaElement).disabled).toBe(true)
    expect(screen.getByLabelText('f').parentElement?.className).toMatch(/disabled/)
  })
})
