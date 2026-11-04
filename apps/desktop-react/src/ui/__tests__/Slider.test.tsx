import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Slider } from '../Slider'

const pointer = (type: string, clientX = 0, button = 0) => new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX })

function setup(props: Partial<Parameters<typeof Slider>[0]> = {}) {
  const onCommit = vi.fn()
  const onSlide = vi.fn()
  const onSlideCancel = vi.fn()
  render(
    <Slider value={1.75} min={1.3} max={2.2} step={0.05} label="行高" onCommit={onCommit} onSlide={onSlide} onSlideCancel={onSlideCancel} {...props} />,
  )
  const bar = screen.getByRole('slider', { name: '行高' })
  bar.getBoundingClientRect = () => ({ left: 0, right: 100, top: 0, bottom: 16, width: 100, height: 16, x: 0, y: 0, toJSON: () => ({}) })
  return { bar, onCommit, onSlide, onSlideCancel }
}

describe('Slider', () => {
  it('按格走的数没有浮点尾巴', () => {
    const { bar, onCommit } = setup()
    fireEvent.keyDown(bar, { key: 'ArrowRight' })
    expect(onCommit).toHaveBeenLastCalledWith(1.8)
    fireEvent.keyDown(bar, { key: 'ArrowLeft' })
    expect(onCommit).toHaveBeenLastCalledWith(1.7)
  })

  it('拖动中每一步都报 onSlide,只在松手时报 onCommit', () => {
    const { bar, onCommit, onSlide } = setup()
    fireEvent(bar, pointer('pointerdown', 0))
    expect(onSlide).toHaveBeenLastCalledWith(1.3)
    act(() => {
      window.dispatchEvent(pointer('pointermove', 50))
    })
    expect(onSlide).toHaveBeenLastCalledWith(1.75)
    expect(onCommit).not.toHaveBeenCalled()
    act(() => {
      bar.dispatchEvent(pointer('pointerup', 50))
    })
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenLastCalledWith(1.75)
  })

  it('取消时画回按下那一刻,报 onSlideCancel,不报 onCommit', () => {
    const { bar, onCommit, onSlideCancel } = setup()
    fireEvent(bar, pointer('pointerdown', 100))
    expect(bar.getAttribute('aria-valuenow')).toBe('2.2')
    act(() => {
      bar.dispatchEvent(pointer('pointercancel'))
    })
    expect(bar.getAttribute('aria-valuenow')).toBe('1.75')
    expect(onSlideCancel).toHaveBeenCalledTimes(1)
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('右键不开始拖', () => {
    const { bar, onSlide } = setup()
    fireEvent(bar, pointer('pointerdown', 50, 2))
    expect(onSlide).not.toHaveBeenCalled()
  })

  it('钮缺省悬停才长出来,要常驻由落点说', () => {
    const { bar } = setup()
    expect(bar.getAttribute('data-knob')).toBe('hover')
    render(<Slider value={1} label="音量" knob="always" onCommit={() => {}} />)
    expect(screen.getByRole('slider', { name: '音量' }).getAttribute('data-knob')).toBe('always')
  })
})
